/**
 * Shiprocket courier updates. DELIVERED starts the 7-day clock after which the held payment is
 * released to the artisan if the patron doesn't tap "I received it" (see `jobs`).
 * Shiprocket > Settings > API > Webhooks: this URL, token in the x-api-key header
 * (secret SHIPROCKET_WEBHOOK_TOKEN). Deployed with verify_jwt off.
 */
import { service } from '../_shared/auth.ts';
import { safeEqual } from '../_shared/crypto.ts';

const db = service();

Deno.serve(async (req) => {
  const tok = Deno.env.get('SHIPROCKET_WEBHOOK_TOKEN') ?? '';
  if (req.method !== 'POST' || !tok || !safeEqual(req.headers.get('x-api-key') ?? '', tok)) return new Response('', { status: 401 });
  try {
    const b = await req.json();
    const awb = String(b?.awb ?? '').slice(0, 40);
    if (awb && String(b?.current_status ?? '').toUpperCase() === 'DELIVERED') {
      await db.from('orders').update({ status: 'delivered', delivered_at: new Date().toISOString() }).eq('tracking', awb).eq('status', 'shipped');
    }
    return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });
  } catch {
    return new Response('', { status: 400 });
  }
});
