// Confirming a paid checkout: one place, used by the app's "payment done" call, the Razorpay
// webhook and the daily check. Safe to run twice: only orders still awaiting payment change.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import { paymentIsGood } from './razorpay.ts';
import { pushToUser } from './push.ts';

export async function confirmCheckout(db: SupabaseClient, checkoutId: string, paymentId: string): Promise<'paid' | 'already' | 'bad'> {
  const { data: c } = await db.from('checkouts').select('*').eq('id', checkoutId).maybeSingle();
  if (!c?.razorpay_order_id) return 'bad';
  if (c.status === 'paid') return 'already';
  if (!(await paymentIsGood(paymentId, c.razorpay_order_id, Number(c.amount_paise)))) return 'bad';
  // Only the first caller flips created -> paid; a parallel webhook sees 0 rows and stops.
  const { data: won } = await db.from('checkouts').update({ status: 'paid' }).eq('id', checkoutId).eq('status', 'created').select('id');
  if (!won?.length) return 'already';
  const { data: orders } = await db.from('orders').update({ status: 'new', paid: true, payment_ref: paymentId, razorpay_payment_id: paymentId })
    .eq('checkout_id', checkoutId).eq('status', 'awaiting_payment').select('id, artisan_uid, items');
  for (const o of orders ?? []) {
    for (const it of (o.items ?? []) as { id: string }[]) await db.rpc('works_take_stock', { p_work: it.id });
    if (o.artisan_uid) await pushToUser(db, o.artisan_uid, 'New order on Pahun', 'Someone bought your work. Open Pahun to pack it.', { url: '/dash' }).catch(() => {});
  }
  return 'paid';
}
