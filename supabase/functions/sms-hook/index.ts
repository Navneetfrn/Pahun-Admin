/**
 * Supabase Auth "Send SMS" hook: every sign-in code goes through here, so it has a daily cap
 * per phone number (5) and a project-wide ceiling (20,000 a day) before an SMS is paid for.
 * Sends through MSG91 (DLT-registered template). Secrets: SEND_SMS_HOOK_SECRET (from
 * Authentication > Hooks), MSG91_AUTH_KEY, MSG91_TEMPLATE_ID. The code is never logged.
 * The store reviewer's number is a Supabase "test phone number" with a fixed code, so no SMS
 * is sent for it and its code is never printed anywhere.
 */
import { service } from '../_shared/auth.ts';
import { safeEqual } from '../_shared/crypto.ts';
import { LIMITS, takeDailySlot } from '../_shared/limits.ts';

const db = service();
const err = (http_code: number, message: string) => Response.json({ error: { http_code, message } }, { status: http_code });

/** Standard Webhooks signature check (what Supabase Auth hooks use). */
async function signed(req: Request, body: string) {
  const secret = (Deno.env.get('SEND_SMS_HOOK_SECRET') ?? '').replace(/^v1,whsec_/, '');
  const id = req.headers.get('webhook-id') ?? '', ts = req.headers.get('webhook-timestamp') ?? '';
  if (!secret || !id || !ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', Uint8Array.from(atob(secret), (c) => c.charCodeAt(0)), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`)));
  const expected = 'v1,' + btoa(String.fromCharCode(...mac));
  return (req.headers.get('webhook-signature') ?? '').split(' ').some((s) => safeEqual(s, expected));
}

Deno.serve(async (req) => {
  const body = await req.text();
  if (!(await signed(req, body))) return err(401, 'Not signed');
  try {
    const { user, sms } = JSON.parse(body);
    const phone = String(user?.phone ?? '').replace(/\D/g, '');
    if (phone.length < 10 || !/^\d{4,8}$/.test(String(sms?.otp ?? ''))) return err(400, 'Bad request');
    if (!(await takeDailySlot(db, phone, 'sms', LIMITS.smsPerPhone, LIMITS.smsProject))) {
      return err(429, 'Too many codes for this number today. Try again tomorrow.');
    }
    const r = await fetch('https://control.msg91.com/api/v5/flow', {
      method: 'POST',
      headers: { authkey: Deno.env.get('MSG91_AUTH_KEY') ?? '', 'Content-Type': 'application/json' },
      body: JSON.stringify({ template_id: Deno.env.get('MSG91_TEMPLATE_ID'), short_url: '0', recipients: [{ mobiles: phone.length === 10 ? '91' + phone : phone, otp: String(sms.otp) }] }),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) { console.error('msg91', r.status); return err(502, 'Could not send the code. Try again.'); }
    return Response.json({});
  } catch (e) {
    console.error('sms-hook', e instanceof Error ? e.message : 'error');
    return err(500, 'Could not send the code. Try again.');
  }
});
