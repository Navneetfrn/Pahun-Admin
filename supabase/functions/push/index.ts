/**
 * Push campaigns from the ops admin (Supabase Edge Function `push`), sent with Expo's push service.
 *
 * POST { templateId, test: true }   sends only to the signed-in staff member's own phone
 *                                    (the app account with the same email)
 * POST { templateId }               sends to the template's audience, after the admin confirmed
 *
 * Only staff who signed in with their authenticator code can call it. Limits: at most 3
 * audience sends a day, and nobody gets more than one campaign message every 3 days. Only
 * people who allowed notifications are in an audience. Progress is written to push_sends.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { cors, fail, json } from '../_shared/http.ts';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const db = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const EXPO = 'https://exp.host/--/api/v2/push/send';
const expoToken = Deno.env.get('EXPO_ACCESS_TOKEN');

async function sendBatch(messages: unknown[]) {
  const r = await fetch(EXPO, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(expoToken ? { Authorization: `Bearer ${expoToken}` } : {}) },
    body: JSON.stringify(messages),
  });
  const body = await r.json().catch(() => ({}));
  const data: { status?: string }[] = Array.isArray(body?.data) ? body.data : [];
  return data.filter((d) => d.status === 'ok').length;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('Use POST', 405);
  try {
    const caller = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: ok } = await caller.rpc('is_ops');
    if (!ok) return fail('Sign in with your authenticator code first', 401);
    const { data: u } = await caller.auth.getUser();
    const staff = u.user?.email ?? 'staff';

    const b = await req.json().catch(() => ({}));
    const { data: t } = await db.from('push_templates').select('*').eq('id', b.templateId).single();
    if (!t) return fail('Template not found', 404);
    if (!t.active && !b.test) return fail('Switch this template on first');

    let ids: string[];
    if (b.test) {
      const { data: me } = await db.from('app_users').select('id').ilike('email', staff);
      ids = (me ?? []).map((r) => r.id);
      if (!ids.length) return fail('Sign in to the Pahun app with your staff email on your phone, allow notifications, then test again.');
    } else {
      const { count } = await db.from('push_sends').select('id', { count: 'exact', head: true }).eq('test', false).gte('at', new Date(Date.now() - 86_400_000).toISOString());
      if ((count ?? 0) >= 3) return fail('Already 3 sends today. Try again tomorrow.', 429);
      const { data: seg, error } = await db.rpc('ops_segment_ids', { p_segment: t.segment });
      if (error) throw error;
      const { data: recent } = await db.from('push_log').select('user_id').gte('at', new Date(Date.now() - 3 * 86_400_000).toISOString());
      const skip = new Set((recent ?? []).map((r) => r.user_id));
      ids = (seg as string[]).filter((id) => !skip.has(id));
    }

    const tokens: { token: string; user_id: string }[] = [];
    for (let i = 0; i < ids.length; i += 500) {
      const { data } = await db.from('push_tokens').select('token, user_id').in('user_id', ids.slice(i, i + 500));
      tokens.push(...(data ?? []));
    }
    const { data: send } = await db.from('push_sends').insert({
      template_id: t.id, template_name: t.name, segment: b.test ? 'test' : t.segment, test: !!b.test,
      people: new Set(tokens.map((x) => x.user_id)).size, status: 'sending', by: staff,
    }).select().single();

    const work = (async () => {
      let delivered = 0;
      for (let i = 0; i < tokens.length; i += 100) {
        const batch = tokens.slice(i, i + 100);
        delivered += await sendBatch(batch.map((x) => ({ to: x.token, title: t.title, body: t.body, data: { screen: t.screen, image: t.image ?? undefined }, sound: 'default' })));
        if (!b.test) await db.from('push_log').insert([...new Set(batch.map((x) => x.user_id))].map((user_id) => ({ user_id })));
        await db.from('push_sends').update({ delivered }).eq('id', send.id);
      }
      await db.from('push_sends').update({ delivered, status: 'done' }).eq('id', send.id);
    })().catch(async (e) => {
      console.error(e);
      await db.from('push_sends').update({ status: 'stopped' }).eq('id', send.id);
    });
    // Keep sending after the reply when the runtime allows it.
    // deno-lint-ignore no-explicit-any
    const rt = (globalThis as any).EdgeRuntime;
    if (rt?.waitUntil) rt.waitUntil(work); else await work;
    return json({ id: send.id, people: send.people });
  } catch (e) {
    console.error(e);
    return fail('Could not send. Please try again.', 500);
  }
});
