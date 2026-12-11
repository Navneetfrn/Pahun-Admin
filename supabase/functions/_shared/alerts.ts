// Alarm emails to the owner (secret OWNER_EMAIL), sent through Resend (RESEND_API_KEY,
// ALERT_FROM_EMAIL). The same problem is emailed at most once every 6 hours; state is kept in
// public.alert_state. Self-contained on purpose: the alarm must not break because another
// feature's email code changed.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export async function sendEmail(to: string, subject: string, lines: string[]) {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) { console.error('email not sent: RESEND_API_KEY is not set'); return false; }
  const from = Deno.env.get('ALERT_FROM_EMAIL') || 'Pahun <alerts@pahun.in>';
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#1D222B">${lines.map((l) => `<p>${esc(l)}</p>`).join('')}<p style="color:#5E6268;font-size:12px">Pahun server alarm · docs/breach-plan.md</p></div>`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, html }),
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  if (!r?.ok) console.error('resend', r?.status);
  return !!r?.ok;
}

/** Emails the owner unless the same `key` was emailed in the last `quietHours`. */
export async function alertOwner(db: SupabaseClient, key: string, subject: string, lines: string[], quietHours = 6) {
  const { data } = await db.from('alert_state').select('last_sent').eq('key', key).maybeSingle();
  if (data?.last_sent && Date.now() - new Date(data.last_sent).getTime() < quietHours * 3600_000) return false;
  const to = Deno.env.get('OWNER_EMAIL');
  if (!to) { console.error('alert not sent: OWNER_EMAIL is not set', key); return false; }
  const ok = await sendEmail(to, `Pahun alert: ${subject}`, lines);
  if (ok) await db.from('alert_state').upsert({ key, last_sent: new Date().toISOString() });
  return ok;
}

/** A check passed: clear its quiet period, so a new failure alerts at once. */
export async function markOk(db: SupabaseClient, key: string, detail?: unknown) {
  await db.from('alert_state').upsert({ key, last_ok: new Date().toISOString(), last_sent: null, ...(detail === undefined ? {} : { detail }) });
}

export type CronFailure = { job: string; at: string; message: string };
/** Timed-job failures not emailed yet (newer than the newest already reported), newest first. */
export function newCronFailures(failed: CronFailure[], seenUntil?: string | null) {
  const after = seenUntil ? new Date(seenUntil).getTime() : 0;
  const fresh = failed.filter((f) => new Date(f.at).getTime() > after).sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  return { fresh, newest: fresh[0]?.at ?? null };
}
