/**
 * Hourly order jobs (pg_cron "orders-jobs"), each small and done in under a minute:
 *   1. Auto-release: delivered 7+ days ago and the patron never tapped "I received it" ->
 *      the held money goes to the artisan. At most 50 orders a run.
 *   2. Payment check (once a day, at the 02:00 IST run): Razorpay orders paid in the last 2 days
 *      that we didn't confirm (phone and webhook both lost) are confirmed now. At most 100 a run.
 * Deployed with verify_jwt off; only pg_cron (x-cron-token) may call it.
 */
import { service } from '../_shared/auth.ts';
import { markOk } from '../_shared/alerts.ts';
import { confirmCheckout } from '../_shared/orders.ts';
import { orderPayments, paymentsOn, releaseHeld } from '../_shared/razorpay.ts';
import { isScheduler } from '../_shared/scheduler.ts';

const db = service();
const AUTO_RELEASE_DAYS = Number(Deno.env.get('AUTO_RELEASE_DAYS') ?? 7);

Deno.serve(async (req) => {
  if (!(await isScheduler(req, db))) return new Response('', { status: 401 });
  if (!paymentsOn()) return Response.json({ ok: true, skipped: 'payments not set up' });
  const out = { released: 0, reconciled: 0, errors: 0 };
  const until = Date.now() + 45_000;
  try {
    const cutoff = new Date(Date.now() - AUTO_RELEASE_DAYS * 86_400_000).toISOString();
    const { data: due } = await db.from('orders').select('id, razorpay_payment_id, artisan_uid').eq('status', 'delivered').is('released_at', null).lt('delivered_at', cutoff).limit(50);
    for (const o of due ?? []) {
      if (Date.now() > until) break;
      try {
        const { data: a } = await db.from('artisan_accounts').select('razorpay_account').eq('artisan_id', o.artisan_uid).maybeSingle();
        await releaseHeld(o.razorpay_payment_id, a?.razorpay_account ?? undefined);
        await db.from('orders').update({ released_at: new Date().toISOString() }).eq('id', o.id);
        out.released++;
      } catch (e) { out.errors++; console.error('release', o.id, e instanceof Error ? e.message : e); }
    }
    // Daily payment check at 20:30 UTC (02:00 IST).
    if (new Date().getUTCHours() === 20) {
      const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
      const { data: open } = await db.from('checkouts').select('id, razorpay_order_id').eq('status', 'created').not('razorpay_order_id', 'is', null).gte('created_at', since).limit(100);
      for (const c of open ?? []) {
        if (Date.now() > until) break;
        try {
          const { items } = await orderPayments(c.razorpay_order_id);
          const paid = items.find((p) => p.status === 'captured' || p.status === 'authorized');
          if (paid && (await confirmCheckout(db, c.id, paid.id)) === 'paid') out.reconciled++;
        } catch (e) { out.errors++; console.error('reconcile', c.id, e instanceof Error ? e.message : e); }
      }
      if (!out.errors) await markOk(db, 'reconcile', out);
    }
    return Response.json({ ok: true, ...out });
  } catch (e) {
    console.error('jobs', e instanceof Error ? e.message : e);
    return Response.json({ ok: false }, { status: 500 });
  }
});
