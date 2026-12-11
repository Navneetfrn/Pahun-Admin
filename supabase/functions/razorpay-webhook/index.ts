/**
 * Razorpay webhook (payment.captured, order.paid). The source of truth for payments: if the
 * phone lost its connection after paying, this still confirms the order. Checks the signature,
 * then asks Razorpay itself before confirming (_shared/orders.ts). Safe to receive twice.
 * Set in Razorpay > Webhooks: URL https://<ref>.supabase.co/functions/v1/razorpay-webhook,
 * secret = RAZORPAY_WEBHOOK_SECRET. Deployed with verify_jwt off.
 */
import { service } from '../_shared/auth.ts';
import { confirmCheckout } from '../_shared/orders.ts';
import { webhookSignatureOk } from '../_shared/razorpay.ts';

const db = service();

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('', { status: 405 });
  const raw = await req.text();
  if (raw.length > 200_000 || !(await webhookSignatureOk(raw, req.headers.get('x-razorpay-signature') ?? ''))) return new Response('', { status: 400 });
  try {
    const evt = JSON.parse(raw);
    const p = evt?.payload?.payment?.entity;
    if ((evt.event === 'payment.captured' || evt.event === 'order.paid') && p?.order_id) {
      const { data: c } = await db.from('checkouts').select('id').eq('razorpay_order_id', p.order_id).maybeSingle();
      if (c) await confirmCheckout(db, c.id, p.id);
    }
    return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } });
  } catch (e) {
    console.error('razorpay webhook', e instanceof Error ? e.message : e);
    return new Response('', { status: 500 }); // Razorpay retries
  }
});
