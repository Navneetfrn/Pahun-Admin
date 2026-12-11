/**
 * Public intake for the ops admin (Supabase Edge Function `collect`).
 *
 * POST { kind: 'contact', name, email?, phone?, topic?, message }   website contact form
 * POST { kind: 'nps', score: 0-10, comment?, userId?, userName? }    in-app survey
 * POST { kind: 'error', platform?, page?, version?, message, details? } app and website errors
 *
 * Open like a contact form, with size limits and a per-sender cap. Error reports have
 * email addresses and phone numbers removed before they are stored.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { cors, fail, json } from '../_shared/http.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const TOPICS = ['General', 'Account help', 'Orders', 'Become a partner', 'Advertising', 'Press', 'Privacy'];
const scrub = (s: string) =>
  s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]').replace(/\+?\d[\d\s-]{8,}\d/g, '[number]');
const since = () => new Date(Date.now() - 86_400_000).toISOString();

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('Use POST', 405);
  try {
    const b = await req.json().catch(() => null);
    if (!b) return fail('Send JSON');

    if (b.kind === 'contact') {
      const message = text(b.message, 4000);
      const email = text(b.email, 120).toLowerCase();
      const phone = text(b.phone, 20).replace(/[^\d+]/g, '');
      if (!message) return fail('Write a message');
      if (!email && !phone) return fail('Add an email or phone so we can reply');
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
      const userId = text(b.userId, 60) || null;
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
      const { count } = await db.from('app_errors').select('id', { count: 'exact', head: true }).gte('at', new Date(Date.now() - 60_000).toISOString());
      if ((count ?? 0) >= 300) return json({ ok: true, dropped: true });
      const { error } = await db.from('app_errors').insert({
        platform: text(b.platform, 20) || null, page: text(b.page, 200) || null, version: text(b.version, 30) || null,
        message, details: scrub(text(b.details, 4000)) || null,
      });
      if (error) throw error;
      return json({ ok: true });
    }
    return fail('Unknown kind');
  } catch (e) {
    console.error(e);
    return fail('Could not save that. Please try again.', 500);
  }
});
