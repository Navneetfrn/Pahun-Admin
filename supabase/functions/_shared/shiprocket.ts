// Shiprocket (domestic shipping). Secrets: SHIPROCKET_EMAIL, SHIPROCKET_PASSWORD (an API user),
// SHIPROCKET_WEBHOOK_TOKEN. Docs: https://apidocs.shiprocket.in/
const BASE = 'https://apiv2.shiprocket.in/v1/external';
let token: { value: string; expires: number } | null = null;

async function getToken() {
  if (token && token.expires > Date.now()) return token.value;
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: Deno.env.get('SHIPROCKET_EMAIL'), password: Deno.env.get('SHIPROCKET_PASSWORD') }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) throw new Error(`Shiprocket login failed (${res.status})`);
  token = { value: data.token, expires: Date.now() + 9 * 86_400_000 };
  return token.value;
}

async function sr<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(BASE + path, {
    method, headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Shiprocket ${res.status}`);
  return data as T;
}

export type Address = { name: string; line1: string; city: string; state: string; pincode: string; country: string; phone: string; email?: string };
export type ShipItem = { id: string; title: string; price_inr: number; dims_cm: number[]; weight_kg: number };

export async function shipOrder(orderRef: string, items: ShipItem[], amountInr: number, gift: boolean, pickupLocation: string, to: Address) {
  const [l, b, h] = items.reduce<[number, number, number]>((m, p) => [Math.max(m[0], p.dims_cm[0]), Math.max(m[1], p.dims_cm[1]), m[2] + p.dims_cm[2]], [0, 0, 0]);
  const created = await sr<{ order_id: number; shipment_id: number }>('POST', '/orders/create/adhoc', {
    order_id: orderRef, order_date: new Date().toISOString().slice(0, 16).replace('T', ' '), pickup_location: pickupLocation,
    billing_customer_name: to.name, billing_last_name: '', billing_address: to.line1, billing_city: to.city, billing_pincode: to.pincode,
    billing_state: to.state, billing_country: to.country, billing_email: to.email ?? 'orders@pahun.in', billing_phone: to.phone,
    shipping_is_billing: true,
    order_items: items.map((p) => ({ name: p.title, sku: p.id, units: 1, selling_price: gift ? 0 : p.price_inr })),
    payment_method: 'Prepaid', sub_total: amountInr, length: l, breadth: b, height: h,
    weight: items.reduce((n, p) => n + Number(p.weight_kg), 0),
  });
  const awb = await sr<{ response: { data: { awb_code: string; courier_name: string } } }>('POST', '/courier/assign/awb', { shipment_id: created.shipment_id });
  await sr('POST', '/courier/generate/pickup', { shipment_id: [created.shipment_id] });
  return { shipmentId: String(created.shipment_id), awb: awb.response.data.awb_code, courier: awb.response.data.courier_name };
}

export const trackAwb = (awb: string) =>
  sr<{ tracking_data: { shipment_track_activities?: { date: string; activity: string; location: string }[] } }>('GET', `/courier/track/awb/${encodeURIComponent(awb)}`);
