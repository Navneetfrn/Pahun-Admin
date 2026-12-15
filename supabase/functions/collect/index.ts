/**
 * Public intake for the ops admin (Supabase Edge Function `collect`).
 *
 * POST { kind: 'contact', name, email?, phone?, topic?, message }   website contact form
 * POST { kind: 'contact', topic: 'App feedback', name?, message, role?, platform?, version? }
 *      in-app feedback from a signed-in person: no robot check (the sign-in is the check),
 *      1 a minute and 5 a day per person, and the reply address comes from their account.
 * POST { kind: 'nps', score: 0-10, comment?, userId?, userName? }    in-app survey
 * POST { kind: 'error', platform?, page?, version?, message, details? } app and website errors
 *
 * Open like a contact form, with size limits and a per-sender cap. Error reports have
 * email addresses and phone numbers removed before they are stored.
 */
import { caller, service } from '../_shared/auth.ts';
import { clientIp, fail, json, preflight, serve, serverError, text } from '../_shared/http.ts';
import { LIMITS, takeDailySlot } from '../_shared/limits.ts';
import { humanCheck } from '../_shared/turnstile.ts';

const db = service();
const TOPICS = ['General', 'Account help', 'Orders', 'Become a partner', 'Advertising', 'Press', 'Privacy', 'Waitlist'];
const scrub = (s: string) =>
  s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]').replace(/\+?\d[\d\s-]{8,}\d/g, '[number]');
const since = () => new Date(Date.now() - 86_400_000).toISOString();

Deno.serve(serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return fail('Use POST', 405);
  try {
    const raw = await req.text();
    if (raw.length > 20_000) return fail('Too long', 413);
    const b = JSON.parse(raw || 'null');
    if (!b || typeof b !== 'object') return fail('Send JSON');
    const ip = clientIp(req);

    if (b.kind === 'contact' && b.topic === 'App feedback') {
      const me = await caller(req);
      if (!me) return fail('Please sign in to send feedback', 401);
      const message = text(b.message, 2000);
      if (message.length < 5) return fail('Write a little more');
      // One a minute (a stuck button or a loop), then five a day.
      const { count: recent } = await db.from('usage_slots').select('id', { count: 'exact', head: true })
        .eq('kind', 'app-feedback').eq('who', me.id).gte('at', new Date(Date.now() - 60_000).toISOString());
      if ((recent ?? 0) > 0) return fail('Please wait a minute before sending more', 429);
      if (!(await takeDailySlot(db, me.id, 'app-feedback', LIMITS.feedbackPerUser))) return fail('Thanks, we have your messages and will reply soon.', 429);
      const about = [text(b.role, 20), text(b.platform, 20), text(b.version, 30)].filter(Boolean).join(' · ');
      const { error } = await db.from('contact_messages').insert({
        name: text(b.name, 100) || null, email: me.email || null, phone: me.phone || null, topic: 'App feedback',
        message: about ? `${message}\n\n(${about})` : message,
      });
      if (error) throw error;
      return json({ ok: true });
    }

    if (b.kind === 'contact') {
      const message = text(b.message, 4000);
      const email = text(b.email, 120).toLowerCase();
      const phone = text(b.phone, 20).replace(/[^\d+]/g, '');
      if (!message) return fail('Write a message');
      if (!email && !phone) return fail('Add an email or phone so we can reply');
      // Staff reply with one tap (a mailto: link), so only a plain address is kept.
      if (email && !/^[^\s@?&#<>",;:()\[\]\\]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email)) return fail('Check the email address');
      if (!(await humanCheck(b.captcha, ip))) return fail('Please tick “I’m not a robot” and try again', 403);
      if (!(await takeDailySlot(db, ip, 'contact-ip', LIMITS.contactPerIp))) return fail('Thanks, we have your messages and will reply soon.', 429);
      const key = email || phone;
      const { count } = await db.from('contact_messages').select('id', { count: 'exact', head: true })
        .or(`email.eq.${JSON.stringify(key)},phone.eq.${JSON.stringify(key)}`).gte('created_at', since());
      if ((count ?? 0) >= 5) return fail('Thanks, we have your messages and will reply soon.', 429);
      const topic = TOPICS.includes(b.topic) ? b.topic : 'General';
      const { error } = await db.from('contact_messages').insert({ name: text(b.name, 100) || null, email: email || null, phone: phone || null, topic, message });
      if (error) throw error;
      return json({ ok: true });
    }

    if (b.kind === 'nps') {
      const score = Number(b.score);
      if (!Number.isInteger(score) || score < 0 || score > 10) return fail('Score must be 0 to 10');
      // The person is whoever is signed in, never an id the phone sends.
      const me = await caller(req);
      const userId = me?.id ?? null;
      if (!userId && !(await takeDailySlot(db, ip, 'nps-ip', 5))) return json({ ok: true, dropped: true });
      if (userId) {
        const { count } = await db.from('nps').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', new Date(Date.now() - 30 * 86_400_000).toISOString());
        if ((count ?? 0) > 0) return json({ ok: true, duplicate: true });
      }
      const { error } = await db.from('nps').insert({ score, comment: text(b.comment, 1000) || null, user_id: userId, user_name: text(b.userName, 100) || null });
      if (error) throw error;
      return json({ ok: true });
    }

    if (b.kind === 'error') {
      const message = scrub(text(b.message, 500));
      if (!message) return fail('No message');
      if (!(await takeDailySlot(db, ip, 'error-ip', LIMITS.errorsPerIp, 50_000))) return json({ ok: true, dropped: true });
      const { error } = await db.from('app_errors').insert({
        platform: text(b.platform, 20) || null, page: text(b.page, 200) || null, version: text(b.version, 30) || null,
        message, details: scrub(text(b.details, 4000)) || null,
      });
      if (error) throw error;
      return json({ ok: true });
    }
    return fail('Unknown kind');
  } catch (e) {
    if (e instanceof SyntaxError) return fail('Send JSON');
    return serverError('collect', e);
  }
}));
