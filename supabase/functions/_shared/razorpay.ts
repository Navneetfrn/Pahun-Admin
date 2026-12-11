// Everything that talks to Razorpay (Route: split and hold) lives here, so one fix covers every
// payment. Secrets: RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET.
// Docs: https://razorpay.com/docs/api/payments/route/
import { hmacHex, safeEqual } from './crypto.ts';

const RZ = 'https://api.razorpay.com/v1/';
export const keyId = () => Deno.env.get('RAZORPAY_KEY_ID') ?? '';
const keySecret = () => Deno.env.get('RAZORPAY_KEY_SECRET') ?? '';
export const paymentsOn = () => !!(keyId() && keySecret());

export async function rz<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(RZ + path, {
    method: init.method ?? 'GET',
    headers: { Authorization: 'Basic ' + btoa(`${keyId()}:${keySecret()}`), ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Razorpay ${res.status}: ${data?.error?.code ?? 'request failed'}`);
  return data as T;
}

/** An INR order whose artisan shares are transferred to their linked accounts, held until delivery. */
export function createHeldOrder(amountPaise: number, receipt: string, transfers: { account: string; amountPaise: number; notes: Record<string, string> }[]) {
  return rz<{ id: string; amount: number; currency: 'INR' }>('orders', {
    method: 'POST',
    body: {
      amount: amountPaise, currency: 'INR', receipt,
      transfers: transfers.map((t) => ({ account: t.account, amount: t.amountPaise, currency: 'INR', notes: t.notes, linked_account_notes: Object.keys(t.notes), on_hold: true })),
    },
  });
}

/** Checkout's signature proves this payment belongs to this order. */
export async function checkoutSignatureOk(orderId: string, paymentId: string, signature: string) {
  return !!keySecret() && safeEqual(await hmacHex(keySecret(), `${orderId}|${paymentId}`), String(signature ?? ''));
}

/** The webhook body really came from Razorpay (header X-Razorpay-Signature). */
export async function webhookSignatureOk(rawBody: string, signature: string) {
  const s = Deno.env.get('RAZORPAY_WEBHOOK_SECRET');
  return !!s && safeEqual(await hmacHex(s, rawBody), String(signature ?? ''));
}

/** Asks Razorpay itself: did this payment go through, for this order, for the full amount?
 *  An authorised payment is captured now, so goods are never sent for money that is later released back. */
export async function paymentIsGood(paymentId: string, orderId: string, amountPaise: number) {
  const p = await rz<{ order_id: string; amount: number; currency: string; status: string }>(`payments/${encodeURIComponent(paymentId)}`);
  if (p.order_id !== orderId || p.amount !== amountPaise || p.currency !== 'INR') return false;
  if (p.status === 'captured') return true;
  if (p.status !== 'authorized') return false;
  try {
    const c = await rz<{ status: string }>(`payments/${encodeURIComponent(paymentId)}/capture`, { method: 'POST', body: { amount: amountPaise, currency: 'INR' } });
    if (c.status === 'captured') return true;
  } catch { /* checked again below */ }
  return (await rz<{ status: string }>(`payments/${encodeURIComponent(paymentId)}`)).status === 'captured';
}

/** Payments made to an order (for the daily check). */
export const orderPayments = (orderId: string) =>
  rz<{ items: { id: string; status: string; amount: number }[] }>(`orders/${encodeURIComponent(orderId)}/payments`);

/** Releases the held artisan transfers of a payment. Safe to call twice. */
export async function releaseHeld(paymentId: string, account?: string) {
  const { items } = await rz<{ items: { id: string; recipient: string; on_hold: boolean }[] }>(`payments/${encodeURIComponent(paymentId)}/transfers`);
  for (const t of items.filter((x) => x.on_hold && (!account || x.recipient === account))) {
    await rz(`transfers/${t.id}`, { method: 'PATCH', body: { on_hold: false } });
  }
}
