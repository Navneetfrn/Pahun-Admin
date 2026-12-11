/**
 * Push campaigns from the ops admin (Supabase Edge Function `push`).
 *
 * POST { templateId, test: true }   sends at once, only to the signed-in staff member's own
 *                                    phones (the app account with the same email)
 * POST { templateId }               adds the send to the queue and returns at once; push-worker
 *                                    sends it 500 people at a time
 *
 * Only staff signed in with their authenticator code can call it. Limits: at most 3 audience
 * sends a day; nobody gets more than one campaign every 3 days; people who switched off
 * "tips and updates" or never allowed notifications are skipped. A real send needs a test
 * send of the same template in the last 24 hours.
 */
import { asCaller, callerIsOps, service } from '../_shared/auth.ts';
import { fail, json, preflight, serve, serverError } from '../_shared/http.ts';
import { LIMITS } from '../_shared/limits.ts';
import { removeDeadTokens, sendPush } from '../_shared/push.ts';

const db = service();
const UUID = /^[0-9a-f-]{36}$/;

Deno.serve(serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return fail('Use POST', 405);
  try {
    if (!(await callerIsOps(req))) return fail('Sign in with your authenticator code first', 401);
    const { data: u } = await asCaller(req).auth.getUser();
    const staff = u.user?.email ?? 'staff';
    const b = await req.json().catch(() => ({}));
    if (!UUID.test(String(b.templateId))) return fail('Template not found', 404);
    const { data: t } = await db.from('push_templates').select('*').eq('id', b.templateId).single();
    if (!t) return fail('Template not found', 404);
    const data = { url: `/${t.screen}`, screen: t.screen, ...(t.image ? { image: t.image } : {}) };

    if (b.test) {
      const { data: me } = await db.from('app_users').select('id').ilike('email', staff.replace(/[\\%_]/g, '\\$&')).limit(3); // exact match: _ and % are ilike wildcards
      const ids = (me ?? []).map((r) => r.id);
      const { data: toks } = ids.length ? await db.from('push_tokens').select('token').in('user_id', ids) : { data: [] };
      if (!toks?.length) return fail('Sign in to the Pahun app with your staff email on your phone, allow notifications, then test again.');
      const r = await sendPush(toks.map((x) => ({ to: x.token, title: t.title, body: t.body, data, channelId: 'updates' })));
      await removeDeadTokens(db, r.dead);
      const { data: send } = await db.from('push_sends').insert({ template_id: t.id, template_name: t.name, segment: 'test', test: true, people: 1, delivered: r.sent, status: 'done', by: staff }).select().single();
      return json({ id: send.id, people: 1, delivered: r.sent });
    }

    if (!t.active) return fail('Switch this template on first');
    const day = new Date(Date.now() - 86_400_000).toISOString();
    const { count: tests } = await db.from('push_sends').select('id', { count: 'exact', head: true }).eq('template_id', t.id).eq('test', true).gte('at', day);
    if (!tests) return fail('Send a test to yourself first, check it on your phone, then send.');
    const { count } = await db.from('push_sends').select('id', { count: 'exact', head: true }).eq('test', false).gte('at', day);
    if ((count ?? 0) >= LIMITS.campaignSendsPerDay) return fail('Already 3 sends today. Try again tomorrow.', 429);
    const { data: sizes } = await db.from('ops_cache').select('value').eq('key', 'segments').maybeSingle();
    const about = Number(sizes?.value?.[t.segment] ?? 0);
    const { data: send, error } = await db.from('push_sends').insert({
      template_id: t.id, template_name: t.name, segment: t.segment, test: false, people: 0, status: 'waiting', by: staff,
    }).select().single();
    if (error) throw error;
    const { error: je } = await db.from('push_jobs').insert({ kind: 'campaign', send_id: send.id, segment: t.segment, title: t.title, body: t.body, data, created_by: staff });
    if (je) throw je;
    return json({ id: send.id, people: about, queued: true });
  } catch (e) {
    return serverError('push', e);
  }
}));
