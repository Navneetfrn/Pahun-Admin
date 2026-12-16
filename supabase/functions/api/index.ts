/**
 * The Pahun app's server (Supabase Edge Function `api`). Replaces the in-memory Node server
 * that used to live in Pahun-App/server, with the same routes, so the app's screens did not
 * have to change. Simple reads and writes of a person's own rows (profile, follows, My Network)
 * can also go straight to the database; the row rules lock them to their owner.
 *
 * Everything here needs a signed-in Supabase user, except GET /health and GET /artisans.
 * Lists come 50 at a time (`?after=` for the next page). Costly or annoying actions have a
 * daily limit per person (see _shared/limits.ts).
 *
 *   GET    /artisans?craft=&state=&cause=&after=   public artisan pages, most followed first (after = the `next` it returned)
 *   POST   /me/push-token            { token, platform }
 *   DELETE /me/push-token            { token }
 *   POST   /artisans/:id/follow      DELETE /artisans/:id/follow
 *   GET    /me/following             GET /artisan/followers
 *   POST   /artisan/notify-followers { title?, body, productId?, askToShare? }  (queued, once per 12 h)
 *   POST   /connections/:key         DELETE /connections/:key        GET /me/connections
 *   POST   /artisans/:id/asks        { kind, text, when?, stay? }    GET /me/asks    PATCH /asks/:id { status, note? }
 *   POST   /orders                   { items, gift?, address, idemKey }  -> Razorpay order (held for the artisans)
 *   POST   /payments/verify          { pahunOrderId, razorpay_order_id, razorpay_payment_id, razorpay_signature }
 *   GET    /me/orders                GET /artisan/orders
 *   POST   /orders/:id/confirm-delivery      POST /artisan/orders/:id/packed      POST /artisan/orders/:id/ship
 *   GET    /shipments/:awb/track
 *   POST   /classes/request          { title, city, seats, inr, days }  artisan asks Pahun to organise an offline class
 *   GET    /meets?city=              open city meets in a city, soonest first (with `going` = mine)
 *   POST   /meets                    { city, title, venue?, startsAt, passInr?, seats?, about?, artisanId? }  a patron organises one
 *   POST   /meets/:id/rsvp           DELETE /meets/:id/rsvp
 *   POST   /invites                  { artisanId, city, coversTravel?, coversStay?, note?, meetId? }  invite a named artisan
 *   POST   /share-links              { target }  the patron's own short link pahun.in/s/<code> for an artisan, piece or post
 *   POST   /go                       { code }  public: a visit to a share link (counted for the sharer), -> { target }
 *   POST   /referrals                { name, craft?, village?, phone }  bring an artisan who isn't on Pahun yet (5 a month)
 *   GET    /me/referrals             the patron's invites and where each one is
 *   POST   /artisan/thanks           { patronId, note? }  an artisan thanks a follower or buyer (once a day per patron)
 *   POST   /artisans/:id/support    { body }  a patron's words of support (50 to 100 words, one per artisan)
 *   GET    /artisan/support          words of support about me, waiting and shown
 *   POST   /artisan/support/:id      { action: 'show' | 'hide' }  the artisan decides what shows on their page
 *   DELETE /me                       delete the account (needs a sign-in in the last 10 minutes)
 *   GET    /me/export                download my data     GET|POST /me/privacy   privacy requests (privacy.ts)
 *   POST   /stall/claim              { code, stall?, craft?, village?, state? }  an artisan links the stall sticker they scanned to their own page
 *   POST   /ops/stall-link           staff only: link a pre-printed QR sticker to an artisan, making their account (see stall.ts)
 */
import { caller, service, type Caller } from '../_shared/auth.ts';
import { hmacHex } from '../_shared/crypto.ts';
import { clientIp, fail, json, preflight, serve, serverError, text } from '../_shared/http.ts';
import { RETRY_SAFE, stripVersion, switchedOff, tooOld, type AppConfig } from '../_shared/appconfig.ts';
import { LIMITS, takeDailySlot } from '../_shared/limits.ts';
import { confirmCheckout } from '../_shared/orders.ts';
import { pushToUser } from '../_shared/push.ts';
import { checkoutSignatureOk, createHeldOrder, keyId, paymentsOn, releaseHeld } from '../_shared/razorpay.ts';
import { shipOrder, trackAwb, type Address } from '../_shared/shiprocket.ts';
import { exportMe, myPrivacyRequests, newPrivacyRequest } from './privacy.ts';
import { stallClaim, stallLink } from './stall.ts';

const db = service();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PAGE = 50;
type Ctx = { req: Request; me: Caller; parts: string[]; body: Record<string, unknown>; q: URLSearchParams };

/** The artisan page owned by this person, if any. */
async function myArtisan(me: Caller) {
  const { data } = await db.from('artisans').select('id, name, visible, slug').eq('id', me.id).maybeSingle();
  return data;
}

/* ---------- public ---------- */
async function listArtisans(q: URLSearchParams) {
  let s = db.from('artisans').select('id, slug, name, craft, village, state, bio, avatar, causes, hosts, verified, followers')
    .eq('visible', true).order('followers', { ascending: false }).order('id').limit(PAGE);
  if (q.get('craft')) s = s.eq('craft', text(q.get('craft'), 60));
  if (q.get('state')) s = s.eq('state', text(q.get('state'), 60));
  if (q.get('cause')) s = s.contains('causes', [text(q.get('cause'), 40)]);
  // Next page after "<followers>:<id>": by followers alone, a page of 50 artisans with the same
  // count (every new artisan has 0) would come back again and again.
  const m = /^(\d{1,9}):([0-9a-f-]{36})$/.exec(q.get('after') ?? '');
  if (m && UUID.test(m[2])) s = s.or(`followers.lt.${m[1]},and(followers.eq.${m[1]},id.gt.${m[2]})`);
  const { data, error } = await s;
  if (error) throw error;
  const last = data[data.length - 1];
  return json({ artisans: data, next: data.length === PAGE ? `${last.followers}:${last.id}` : null }, 200);
}

/* ---------- push tokens ---------- */
async function pushToken({ req, me, body }: Ctx) {
  const token = text(body.token, 200);
  if (!/^Expo(nent)?PushToken\[[\w-]{10,100}\]$/.test(token)) return fail('Invalid push token');
  if (req.method === 'DELETE') {
    await db.from('push_tokens').delete().eq('token', token).eq('user_id', me.id);
    return json({ ok: true });
  }
  const platform = ['ios', 'android'].includes(String(body.platform)) ? String(body.platform) : null;
  const { error } = await db.from('push_tokens').upsert({ token, user_id: me.id, platform, updated_at: new Date().toISOString() });
  if (error) throw error;
  await db.from('app_users').update({ push_opt_in: true }).eq('id', me.id);
  return json({ ok: true });
}

/* ---------- following ---------- */
async function follow({ req, me, parts }: Ctx) {
  const id = parts[1];
  if (!UUID.test(id)) return fail('Artisan not found', 404);
  if (id === me.id) return fail('You can’t follow yourself');
  if (req.method === 'DELETE') {
    await db.from('follows').delete().eq('patron_id', me.id).eq('artisan_id', id);
  } else {
    const { data: a } = await db.from('artisans').select('id').eq('id', id).eq('visible', true).maybeSingle();
    if (!a) return fail('Artisan not found', 404);
    const { error } = await db.from('follows').upsert({ patron_id: me.id, artisan_id: id }, { ignoreDuplicates: true });
    if (error) return error.code === '54000' ? fail('You follow the most artisans allowed', 409) : serverError('follow', error);
  }
  const { data } = await db.from('artisans').select('followers').eq('id', id).maybeSingle();
  return json({ ok: true, followers: data?.followers ?? 0 });
}

async function following({ me, q }: Ctx) {
  let s = db.from('follows').select('artisan_id, created_at').eq('patron_id', me.id).order('created_at', { ascending: false }).limit(PAGE);
  if (q.get('after')) s = s.lt('created_at', text(q.get('after'), 40));
  const { data, error } = await s;
  if (error) throw error;
  return json({ artisans: data.map((r) => r.artisan_id), next: data.length === PAGE ? data[data.length - 1].created_at : null });
}

async function followers({ me, q }: Ctx) {
  const a = await myArtisan(me);
  if (!a) return fail('Not an artisan account', 403);
  let s = db.from('follows').select('patron_id, created_at').eq('artisan_id', a.id).order('created_at', { ascending: false }).limit(PAGE);
  if (q.get('after')) s = s.lt('created_at', text(q.get('after'), 40));
  const { data, error } = await s;
  if (error) throw error;
  const { data: names } = await db.from('profiles').select('id, name').in('id', data.map((r) => r.patron_id));
  const nameOf = new Map((names ?? []).map((n) => [n.id, n.name]));
  const { data: count } = await db.from('artisans').select('followers').eq('id', a.id).single();
  const { data: blocked } = await db.from('blocks').select('blocked').eq('blocker', a.id).in('blocked', data.map((r) => r.patron_id));
  const hide = new Set((blocked ?? []).map((b) => b.blocked));
  return json({
    count: count?.followers ?? 0,
    followers: data.filter((r) => !hide.has(r.patron_id)).map((r) => ({ id: r.patron_id, name: nameOf.get(r.patron_id) || 'A patron', since: r.created_at })),
    next: data.length === PAGE ? data[data.length - 1].created_at : null,
  });
}

/** Queued: the worker sends it in batches. One update per artisan every 12 hours. */
async function notifyFollowers({ me, body }: Ctx) {
  const a = await myArtisan(me);
  if (!a?.visible) return fail('Your page needs to be approved first', 403);
  const since = new Date(Date.now() - LIMITS.notifyFollowersHours * 3600_000).toISOString();
  const { count } = await db.from('push_jobs').select('id', { count: 'exact', head: true }).eq('kind', 'followers').eq('artisan_id', a.id).gte('created_at', since);
  if ((count ?? 0) > 0) return fail('One update every 12 hours', 429);
  const msg = text(body.body, 140);
  if (!msg) return fail('Write a short update');
  const productId = UUID.test(String(body.productId)) ? String(body.productId) : null;
  const url = body.askToShare ? `/share/${a.slug}` : productId ? `/product/${productId}` : `/artisan/${a.slug}`;
  const { data: f } = await db.from('artisans').select('followers').eq('id', a.id).single();
  const { error } = await db.from('push_jobs').insert({ kind: 'followers', artisan_id: a.id, title: text(body.title, 60) || a.name, body: msg, data: { url }, created_by: me.id });
  if (error) throw error;
  return json({ sent: f?.followers ?? 0, queued: true });
}

/* ---------- My Network ---------- */
async function connection({ req, me, parts }: Ctx) {
  const key = text(decodeURIComponent(parts[1] ?? ''), 80);
  if (!key) return fail('Missing person');
  if (req.method === 'DELETE') await db.from('connections').delete().eq('user_id', me.id).eq('other', key);
  else {
    const { error } = await db.from('connections').upsert({ user_id: me.id, other: key }, { ignoreDuplicates: true });
    if (error) return error.code === '54000' ? fail('You have the most connections allowed', 409) : serverError('connection', error);
  }
  return json({ ok: true });
}
async function connections({ me }: Ctx) {
  const { data } = await db.from('connections').select('other').eq('user_id', me.id).order('created_at', { ascending: false }).limit(2000);
  return json({ connections: (data ?? []).map((r) => r.other) });
}

/* ---------- requests to artisans ---------- */
async function newAsk({ me, parts, body }: Ctx) {
  const id = parts[1];
  if (!UUID.test(id)) return fail('Artisan not found', 404);
  const { data: a } = await db.from('artisans').select('id, hosts, visible').eq('id', id).maybeSingle();
  if (!a?.visible) return fail('Artisan not found', 404);
  const kind = String(body.kind);
  if (!['message', 'call', 'meet', 'visit'].includes(kind)) return fail('Unknown request type');
  if (kind === 'visit' && body.stay && !a.hosts) return fail('This artisan does not host stays yet');
  if (await blockedBy(id, me.id)) return fail('This artisan isn’t taking requests from you.', 403);
  if (!(await takeDailySlot(db, me.id, 'ask', LIMITS.asksPerPatron))) return fail('You have sent many requests today. Try again tomorrow.', 429);
  const t = text(body.text, 1000);
  const { data, error } = await db.from('asks').insert({ patron_id: me.id, artisan_id: id, kind, text: t, when_text: text(body.when, 60) || null, stay: !!body.stay }).select('id').single();
  if (error) throw error;
  const { data: p } = await db.from('profiles').select('name').eq('id', me.id).single();
  await pushToUser(db, id, `${p?.name || 'A patron'} wrote to you`, t.slice(0, 120) || kind, { url: '/followers' }).catch(() => {});
  return json({ id: data.id });
}
async function myAsks({ me, q }: Ctx) {
  let s = db.from('asks').select('*').or(`patron_id.eq.${me.id},artisan_id.eq.${me.id}`).order('created_at', { ascending: false }).limit(PAGE);
  if (q.get('after')) s = s.lt('created_at', text(q.get('after'), 40));
  const { data, error } = await s;
  if (error) throw error;
  const others = [...new Set(data.map((r) => (r.patron_id === me.id ? r.artisan_id : r.patron_id)))];
  const { data: blocked } = others.length ? await db.from('blocks').select('blocked').eq('blocker', me.id).in('blocked', others) : { data: [] };
  const hide = new Set((blocked ?? []).map((b) => b.blocked));
  return json({ asks: data.filter((r) => !hide.has(r.patron_id === me.id ? r.artisan_id : r.patron_id)), next: data.length === PAGE ? data[data.length - 1].created_at : null });
}
async function answerAsk({ me, parts, body }: Ctx) {
  const id = parts[1];
  if (!UUID.test(id)) return fail('Request not found', 404);
  const status = String(body.status);
  if (status !== 'accepted' && status !== 'declined') return fail('Status must be accepted or declined');
  const { data, error } = await db.from('asks').update({ status, note: text(body.note, 500) || null }).eq('id', id).eq('artisan_id', me.id).select('patron_id').maybeSingle();
  if (error) throw error;
  if (!data) return fail('Request not found', 404);
  const a = await myArtisan(me);
  await pushToUser(db, data.patron_id, a?.name ?? 'Your artisan', status === 'accepted' ? 'Accepted your request' : 'Can’t make it this time', { url: '/following' }).catch(() => {});
  return json({ ok: true });
}

/* ---------- orders and payments ---------- */
function cleanAddress(a: unknown): Address | null {
  const x = (a ?? {}) as Record<string, unknown>;
  const out = {
    name: text(x.name, 80), line1: text(x.line1, 200), city: text(x.city, 60), state: text(x.state, 60),
    pincode: text(x.pincode, 10).replace(/\D/g, ''), country: text(x.country, 40) || 'India', phone: text(x.phone, 15).replace(/[^\d+]/g, ''),
    email: text(x.email, 120) || undefined,
  };
  return out.name && out.line1 && out.city && out.pincode.length === 6 && out.phone.replace(/\D/g, '').length >= 10 ? out : null;
}

async function createOrder({ me, body }: Ctx) {
  if (!paymentsOn()) return fail('Payments are not switched on yet', 503);
  const ids = Array.isArray(body.items) ? [...new Set(body.items.map(String))].slice(0, 20) : [];
  if (!ids.length || ids.some((i) => !UUID.test(i))) return fail('Unknown product');
  const idemKey = text(body.idemKey, 64);
  if (idemKey.length < 8) return fail('Missing payment key; update the app');
  const address = cleanAddress(body.address);
  if (!address) return fail('Add a full delivery address');

  // A retried tap gets the same Razorpay order, so nobody pays twice.
  const { data: prior } = await db.from('checkouts').select('*').eq('patron_uid', me.id).eq('idem_key', idemKey).maybeSingle();
  if (prior?.razorpay_order_id) return json({ orderId: prior.razorpay_order_id, pahunOrderId: prior.id, amount: Number(prior.amount_paise), currency: 'INR', keyId: keyId() });
  if (!(await takeDailySlot(db, me.id, 'checkout', LIMITS.checkoutsPerPatron))) return fail('Too many payment attempts today. Try again tomorrow.', 429);

  // Prices come from the database, never from the phone.
  const { data: works, error } = await db.from('works').select('id, artisan_id, title, price_inr, stock, status, artisans!inner(visible, name)').in('id', ids);
  if (error) throw error;
  if (works.length !== ids.length || works.some((w) => w.status !== 'live' || w.stock < 1 || !(w.artisans as unknown as { visible: boolean }).visible)) {
    return fail('Something in your bag is no longer available', 409);
  }
  const { data: fee } = await db.from('settings').select('value').eq('key', 'platform_fee_pct').maybeSingle();
  const feePct = Math.min(Math.max(Number(fee?.value ?? 12), 0), 90);
  const byArtisan = new Map<string, typeof works>();
  for (const w of works) byArtisan.set(w.artisan_id, [...(byArtisan.get(w.artisan_id) ?? []), w]);
  const { data: accts } = await db.from('artisan_accounts').select('artisan_id, razorpay_account').in('artisan_id', [...byArtisan.keys()]);
  const acct = new Map((accts ?? []).map((a) => [a.artisan_id, a.razorpay_account]));
  if ([...byArtisan.keys()].some((a) => !acct.get(a))) return fail('One of these artisans can’t take payments yet', 409);

  const amountPaise = works.reduce((n, w) => n + w.price_inr * 100, 0);
  // Only one tap makes the Razorpay order: the one that adds the checkout row. Two taps at the same
  // moment used to make two Razorpay orders and two sets of order rows for one checkout.
  let { data: co, error: ce } = await db.from('checkouts').insert({ patron_uid: me.id, idem_key: idemKey, amount_paise: amountPaise }).select().maybeSingle();
  if (ce && ce.code !== '23505') throw ce;
  if (!co) {
    // An earlier try with this key that never got its Razorpay order (it failed half way): take it
    // over once it is a minute old, so a tap still in progress isn't doubled.
    const { data: stale, error: se } = await db.from('checkouts').update({ amount_paise: amountPaise, created_at: new Date().toISOString() })
      .eq('patron_uid', me.id).eq('idem_key', idemKey).is('razorpay_order_id', null).eq('status', 'created')
      .lt('created_at', new Date(Date.now() - 60_000).toISOString()).select().maybeSingle();
    if (se) throw se;
    if (!stale) return fail('Your payment is already starting. Wait a moment, then try again.', 409);
    co = stale;
    await db.from('orders').delete().eq('checkout_id', co.id).eq('status', 'awaiting_payment');
  }
  const transfers = [...byArtisan.entries()].map(([artisanId, ws]) => ({
    account: acct.get(artisanId)!, amountPaise: Math.round(ws.reduce((n, w) => n + w.price_inr * 100, 0) * (1 - feePct / 100)),
    notes: { pahun_checkout: co.id, artisan: artisanId },
  }));
  const rz = await createHeldOrder(amountPaise, co.id.slice(0, 40), transfers);
  await db.from('checkouts').update({ razorpay_order_id: rz.id }).eq('id', co.id);
  const { data: p } = await db.from('profiles').select('name, phone, city').eq('id', me.id).single();
  const gift = body.gift && typeof body.gift === 'object' ? { recipient: text((body.gift as Record<string, unknown>).recipient, 80), message: text((body.gift as Record<string, unknown>).message, 300) } : null;
  const rows = [...byArtisan.entries()].map(([artisanId, ws], i) => {
    const amount = ws.reduce((n, w) => n + w.price_inr, 0);
    return {
      status: 'awaiting_payment', checkout_id: co.id, patron_uid: me.id, patron_id: me.id, patron_name: p?.name || null, patron_phone: p?.phone || null,
      city: address.city, artisan_uid: artisanId, artisan_name: (ws[0].artisans as unknown as { name: string }).name, item: ws.map((w) => w.title).join(', ').slice(0, 300),
      items: ws.map((w) => ({ id: w.id, title: w.title, price_inr: w.price_inr })), amount, amount_paise: amount * 100,
      artisan_paise: transfers[i].amountPaise, platform_fee: amount - transfers[i].amountPaise / 100, artisan_payout: transfers[i].amountPaise / 100,
      gift, address, razorpay_order_id: rz.id,
    };
  });
  const { error: oe } = await db.from('orders').insert(rows);
  if (oe) throw oe;
  return json({ orderId: rz.id, pahunOrderId: co.id, amount: rz.amount, currency: rz.currency, keyId: keyId() });
}

async function verifyPayment({ me, body }: Ctx) {
  const id = String(body.pahunOrderId);
  if (!UUID.test(id)) return fail('Order not found', 404);
  const { data: c } = await db.from('checkouts').select('razorpay_order_id, patron_uid').eq('id', id).maybeSingle();
  if (!c || c.patron_uid !== me.id) return fail('Order not found', 404);
  const pay = text(body.razorpay_payment_id, 40);
  if (c.razorpay_order_id !== body.razorpay_order_id || !(await checkoutSignatureOk(c.razorpay_order_id, pay, String(body.razorpay_signature)))) {
    return fail('Payment could not be verified');
  }
  const r = await confirmCheckout(db, id, pay);
  if (r === 'bad') return fail('Payment has not gone through yet. If money left your account, it will be confirmed or refunded within a day.', 402);
  return json({ ok: true });
}

const ORDER_COLS = 'id, created_at, status, item, items, amount, gift, tracking, delivered_at, released_at, artisan_name, artisan_uid, city';
async function myOrders({ me, q }: Ctx, artisanSide: boolean) {
  let s = db.from('orders').select(artisanSide ? ORDER_COLS + ', address' : ORDER_COLS)
    .eq(artisanSide ? 'artisan_uid' : 'patron_uid', me.id).neq('status', 'awaiting_payment').order('created_at', { ascending: false }).limit(PAGE);
  if (q.get('after')) s = s.lt('created_at', text(q.get('after'), 40));
  const { data, error } = await s;
  if (error) throw error;
  // Artisans see where to ship only once it's paid and not yet shipped: no phone number, ever.
  const rows = (data as unknown as Record<string, unknown>[]).map((o) => artisanSide && o.address
    ? { ...o, address: ['new', 'packed'].includes(String(o.status)) ? { name: (o.address as Address).name, city: (o.address as Address).city, pincode: (o.address as Address).pincode } : null }
    : o);
  return json({ orders: rows, next: rows.length === PAGE ? rows[rows.length - 1].created_at : null });
}

async function orderFor(id: string, field: 'patron_uid' | 'artisan_uid', me: Caller) {
  if (!UUID.test(id)) return null;
  const { data } = await db.from('orders').select('*').eq('id', id).eq(field, me.id).maybeSingle();
  return data;
}

async function confirmDelivery({ me, parts }: Ctx) {
  const o = await orderFor(parts[1], 'patron_uid', me);
  if (!o) return fail('Order not found', 404);
  if (o.released_at) return json({ released: true });
  if (!['shipped', 'delivered'].includes(o.status)) return fail('Order has not shipped yet', 409);
  const { data: acct } = await db.from('artisan_accounts').select('razorpay_account').eq('artisan_id', o.artisan_uid).maybeSingle();
  await releaseHeld(o.razorpay_payment_id, acct?.razorpay_account ?? undefined);
  await db.from('orders').update({ status: 'delivered', delivered_at: o.delivered_at ?? new Date().toISOString(), released_at: new Date().toISOString() }).eq('id', o.id);
  return json({ released: true });
}

async function packed({ me, parts }: Ctx) {
  if (!UUID.test(parts[2])) return fail('Order not found', 404);
  const { data } = await db.from('orders').update({ status: 'packed' }).eq('id', parts[2]).eq('artisan_uid', me.id).eq('status', 'new').select('id');
  return data?.length ? json({ ok: true }) : fail('Order is not ready to pack', 409);
}

async function ship({ me, parts }: Ctx) {
  const o = await orderFor(parts[2], 'artisan_uid', me);
  if (!o || !['new', 'packed'].includes(o.status)) return fail('Order is not ready to ship', 409);
  if (!o.address) return fail('Order has no delivery address');
  const { data: acct } = await db.from('artisan_accounts').select('pickup_location').eq('artisan_id', me.id).maybeSingle();
  if (!acct?.pickup_location) return fail('Pahun hasn’t set up your pickup address yet. Call us.', 409);
  // One courier booking per order: a double tap (or two phones) used to book and pay for two.
  const { data: mine } = await db.from('orders').update({ shipment_id: 'booking' }).eq('id', o.id).eq('artisan_uid', me.id)
    .in('status', ['new', 'packed']).is('shipment_id', null).select('id');
  if (!mine?.length) return fail('This order is already being shipped', 409);
  const ids = ((o.items ?? []) as { id: string }[]).map((i) => i.id);
  const { data: ws } = await db.from('works').select('id, title, price_inr, dims_cm, weight_kg').in('id', ids);
  let r: Awaited<ReturnType<typeof shipOrder>>;
  try {
    r = await shipOrder(o.id, ws ?? [], Number(o.amount), !!o.gift, acct.pickup_location, o.address);
  } catch (e) {
    await db.from('orders').update({ shipment_id: null }).eq('id', o.id).eq('shipment_id', 'booking');
    throw e;
  }
  await db.from('orders').update({ status: 'shipped', shipment_id: r.shipmentId, tracking: r.awb }).eq('id', o.id);
  await pushToUser(db, o.patron_uid, 'Your piece is on its way', `Shipped with ${r.courier}. Tracking ${r.awb}.`, { url: '/following' }).catch(() => {});
  return json({ awb: r.awb, courier: r.courier });
}

async function track({ me, parts }: Ctx) {
  const awb = text(decodeURIComponent(parts[1] ?? ''), 40);
  const { count } = await db.from('orders').select('id', { count: 'exact', head: true }).eq('tracking', awb).or(`patron_uid.eq.${me.id},artisan_uid.eq.${me.id}`);
  if (!count) return fail('Shipment not found', 404);
  const t = await trackAwb(awb);
  const acts = t.tracking_data.shipment_track_activities ?? [];
  return json({ status: acts[0]?.activity ?? 'Booked', events: acts.map((a) => ({ at: a.date, status: a.activity, location: a.location })) });
}

/* ---------- offline classes ---------- */
/** An artisan asks Pahun to organise an offline class. Staff pick it up in the admin panel. */
async function classRequest({ me, body }: Ctx) {
  const a = await myArtisan(me);
  if (!a) return fail('Only artisans can organise a class', 403);
  const title = text(body.title, 60);
  const city = text(body.city, 40);
  if (!title || !city) return fail('Add what you will teach and the city');
  const int = (v: unknown, lo: number, hi: number, d: number) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
  };
  if (!(await takeDailySlot(db, me.id, 'class-request', LIMITS.classRequestsPerArtisan))) return fail('You have sent many class requests today. Try again tomorrow.', 429);
  // The price is only the artisan's wish; staff confirm the final price before seats open.
  const { data, error } = await db.from('class_requests').insert({
    artisan_id: me.id, artisan_name: a.name ?? '', title, city,
    seats: int(body.seats, 5, 60, 20), price_inr: int(body.inr, 0, 20000, 0), booking_days: int(body.days, 3, 30, 14),
  }).select('id').single();
  if (error) throw error;
  return json({ id: data.id, status: 'new' });
}

/* ---------- city meets (organised by patrons) ---------- */
const MEET_COLS = 'id, host_id, host_name, city, title, venue, starts_at, pass_inr, seats, artisan_id, artisan_name, about, going, status';
const intIn = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
async function myName(me: Caller) {
  const { data } = await db.from('profiles').select('name, role').eq('id', me.id).maybeSingle();
  return data;
}

async function listMeets({ me, q }: Ctx) {
  const city = text(q.get('city'), 40);
  if (!city) return fail('Pick a city');
  const { data, error } = await db.from('city_meets').select(MEET_COLS).eq('status', 'open').ilike('city', city.replace(/[%_]/g, ''))
    .gte('starts_at', new Date(Date.now() - 6 * 3600_000).toISOString()).order('starts_at').limit(PAGE);
  if (error) throw error;
  const ids = (data ?? []).map((m) => m.id);
  const { data: mine } = ids.length ? await db.from('city_meet_rsvps').select('meet_id').eq('user_id', me.id).in('meet_id', ids) : { data: [] };
  const going = new Set((mine ?? []).map((r) => r.meet_id));
  return json({ meets: (data ?? []).map((m) => ({ ...m, mine: m.host_id === me.id, imGoing: going.has(m.id) })) });
}

/** A patron organises a meet. Patrons in that city are told (queued push, once per meet). */
async function newMeet({ me, body }: Ctx) {
  const p = await myName(me);
  if (p?.role !== 'patron') return fail('Only patrons can organise a city meet', 403);
  const city = text(body.city, 40);
  const title = text(body.title, 60);
  const at = new Date(String(body.startsAt));
  if (!city || !title) return fail('Add a title and the city');
  if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 3600_000 || at.getTime() > Date.now() + 180 * 86400_000) return fail('Pick a date in the next 6 months');
  let artisan: { id: string; name: string } | null = null;
  if (body.artisanId) {
    if (!UUID.test(String(body.artisanId))) return fail('Artisan not found', 404);
    const { data: a } = await db.from('artisans').select('id, name, visible').eq('id', String(body.artisanId)).maybeSingle();
    if (!a?.visible) return fail('Artisan not found', 404);
    artisan = a;
  }
  if (!(await takeDailySlot(db, me.id, 'city-meet', LIMITS.meetsPerPatron))) return fail('You have organised many meets today. Try again tomorrow.', 429);
  const { data: m, error } = await db.from('city_meets').insert({
    host_id: me.id, host_name: p.name ?? '', city, title, venue: text(body.venue, 120), starts_at: at.toISOString(),
    pass_inr: intIn(body.passInr, 0, 5000, 0), seats: intIn(body.seats, 2, 500, 30), about: text(body.about, 500),
    artisan_id: artisan?.id ?? null, artisan_name: artisan?.name ?? '',
  }).select(MEET_COLS).single();
  if (error) throw error;
  await db.from('city_meet_rsvps').insert({ meet_id: m.id, user_id: me.id });
  const when = at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
  await db.from('push_jobs').insert({ kind: 'city', meet_id: m.id, title: `City meet in ${city}`.slice(0, 65),
    body: `${p.name || 'A patron'} is organising "${title}" on ${when}. Tap to join.`.slice(0, 180), data: { url: `/melas?meet=${m.id}` }, created_by: me.id });
  return json({ meet: { ...m, going: m.going + 1, mine: true, imGoing: true } }, 201);
}

async function rsvp({ req, me, parts }: Ctx) {
  const id = parts[1];
  if (!UUID.test(id)) return fail('Meet not found', 404);
  if (req.method === 'DELETE') {
    await db.from('city_meet_rsvps').delete().eq('meet_id', id).eq('user_id', me.id);
    return json({ going: false });
  }
  const { data: m } = await db.from('city_meets').select('id, status, seats, going, starts_at').eq('id', id).maybeSingle();
  if (!m || m.status !== 'open') return fail('Meet not found', 404);
  if (m.going >= m.seats) return fail('This meet is full', 409);
  const { error } = await db.from('city_meet_rsvps').upsert({ meet_id: id, user_id: me.id }, { ignoreDuplicates: true });
  if (error) {
    if (error.hint === 'meet_full') return fail('This meet is full', 409); // the last seat went to someone else just now
    throw error;
  }
  return json({ going: true });
}

/** A patron invites a named artisan to their city and says which costs they will cover. Staff arrange it. */
async function inviteArtisan({ me, body }: Ctx) {
  const id = String(body.artisanId ?? '');
  if (!UUID.test(id)) return fail('Pick an artisan');
  const { data: a } = await db.from('artisans').select('id, name, visible').eq('id', id).maybeSingle();
  if (!a?.visible) return fail('Artisan not found', 404);
  const city = text(body.city, 40);
  if (!city) return fail('Add the city');
  const meetId = UUID.test(String(body.meetId)) ? String(body.meetId) : null;
  if (!(await takeDailySlot(db, me.id, 'artisan-invite', LIMITS.invitesPerPatron))) return fail('You have sent many invites today. Try again tomorrow.', 429);
  const p = await myName(me);
  const { data, error } = await db.from('artisan_invites').insert({
    patron_id: me.id, patron_name: p?.name ?? '', artisan_id: a.id, artisan_name: a.name ?? '', city, meet_id: meetId,
    covers_travel: body.coversTravel === true, covers_stay: body.coversStay === true, note: text(body.note, 500),
  }).select('id').single();
  if (error) throw error;
  return json({ id: data.id, status: 'new' }, 201);
}

/* ---------- share links (patron titles) ---------- */
const TARGET = /^(artisan|work|post|craft|class|mela):[A-Za-z0-9_-]{1,64}$/;
const BOT = /bot|crawl|spider|preview|facebookexternalhit|whatsapp|slack|telegram|discord|embedly|headless|curl|wget|python|okhttp/i;

/** A visitor's fingerprint: network address + browser, keyed with a server secret. The address itself is never stored. */
async function visitorHash(req: Request) {
  const ua = (req.headers.get('user-agent') ?? '').slice(0, 300);
  return (await hmacHex(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? 'pahun', `${clientIp(req)}|${ua}`)).slice(0, 40);
}

async function shareLink({ req, me, body }: Ctx) {
  const target = text(body.target, 80);
  if (!TARGET.test(target)) return fail('Nothing to share');
  if (!(await takeDailySlot(db, me.id, 'share-link', LIMITS.shareLinksPerPatron))) return fail('You have shared a lot today. Try again tomorrow.', 429);
  const { data, error } = await db.rpc('share_link_for', { p_patron: me.id, p_target: target, p_fp: await visitorHash(req) });
  if (error) throw error;
  return json({ code: data, url: `https://pahun.in/s/${data}` });
}

/** A visit to pahun.in/s/<code>. Link-preview robots and bad codes are sent on without counting. */
async function go(req: Request) {
  const raw = await req.text();
  let code = '';
  try { code = text(JSON.parse(raw || '{}').code, 8); } catch { /* not JSON */ }
  if (!/^[A-Za-z0-9]{8}$/.test(code)) return json({ target: null });
  const ua = req.headers.get('user-agent') ?? '';
  const visitor = BOT.test(ua) || !ua ? null : await visitorHash(req);
  if (visitor && !(await takeDailySlot(db, visitor, 'link-visit', LIMITS.linkVisitsPerVisitor))) return json({ target: null });
  const viewer = await caller(req);
  const { data, error } = await db.rpc('share_link_click', { p_code: code, p_visitor: visitor, p_viewer: viewer?.id ?? null });
  if (error) return serverError('go', error);
  return json({ target: data ?? null });
}

/* ---------- bring an artisan, thank-you notes, words of support (patron titles step 3) ---------- */
const phoneKey = (p: unknown) => String(p ?? '').replace(/\D/g, '').slice(-10);

async function newReferral({ me, body }: Ctx) {
  const name = text(body.name, 80);
  const key = phoneKey(body.phone);
  if (!name) return fail('Add the artisan’s name');
  if (!/^[6-9]\d{9}$/.test(key)) return fail('Add their 10-digit mobile number');
  if (key === phoneKey(me.phone)) return fail('That’s your own number');
  const p = await myName(me);
  if (p?.role !== 'patron') return fail('Only patrons can bring artisans', 403);
  const monthAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { count } = await db.from('artisan_referrals').select('id', { count: 'exact', head: true }).eq('patron_id', me.id).gte('created_at', monthAgo);
  if ((count ?? 0) >= LIMITS.referralsPerMonth) return fail('You can bring up to 5 artisans a month. Thank you for helping so many!', 429);
  // Already on Pahun (an artisan application or an account with that number)?
  const { data: known } = await db.from('partners').select('id').eq('type', 'artisan').like('phone', `%${key}`).limit(1);
  if (known?.length) return fail('This artisan has already applied to Pahun', 409);
  const { data, error } = await db.from('artisan_referrals').insert({
    patron_id: me.id, name, craft: text(body.craft, 80), village: text(body.village, 80), phone_key: key,
  }).select('id').single();
  if (error) return error.code === '23505' ? fail('Someone has already invited this artisan', 409) : serverError('referral', error);
  return json({ id: data.id, status: 'invited', joinUrl: 'https://pahun.in/join.html?as=artisan' }, 201);
}

async function myReferrals({ me }: Ctx) {
  const { data, error } = await db.from('artisan_referrals').select('id, name, craft, village, status, created_at')
    .eq('patron_id', me.id).order('created_at', { ascending: false }).limit(PAGE);
  if (error) throw error;
  return json({ referrals: data });
}

async function sendThanks({ me, body }: Ctx) {
  const a = await myArtisan(me);
  if (!a?.visible) return fail('Only approved artisans can send thank-you notes', 403);
  const patron = String(body.patronId ?? '');
  if (!UUID.test(patron)) return fail('Pick a patron');
  const [{ data: f }, { data: o }] = await Promise.all([
    db.from('follows').select('patron_id').eq('patron_id', patron).eq('artisan_id', a.id).maybeSingle(),
    db.from('orders').select('id').eq('patron_uid', patron).eq('artisan_uid', a.id).limit(1),
  ]);
  if (!f && !o?.length) return fail('You can thank people who follow you or bought from you', 403);
  if (await blockedBy(patron, a.id)) return fail('This patron isn’t taking notes from you.', 403);
  if (!(await takeDailySlot(db, `${a.id}:${patron}`, 'thank-note', 1))) return fail('You have thanked them today already', 429);
  if (!(await takeDailySlot(db, a.id, 'thank-notes', LIMITS.thanksPerArtisan))) return fail('That’s a lot of thank-you notes today. Try again tomorrow.', 429);
  const note = text(body.note, 120);
  const { error } = await db.from('thank_notes').insert({ artisan_id: a.id, patron_id: patron, note });
  if (error) throw error;
  await pushToUser(db, patron, `${a.name} thanked you`, note || 'Thank you for supporting my craft!', { url: '/following' }).catch(() => {});
  return json({ ok: true }, 201);
}

const HOLD: [RegExp, string][] = [
  [/https?:\/\/|www\.|\.(com|in|net|org)\b/i, 'link'],
  [/\+?\d[\d\s-]{8,}\d/, 'phone number'],
  [/[\w.+-]+@[\w-]+\.[\w.]+/, 'email'],
  [/(₹|rs\.?\s*\d|inr\s*\d|\bprice\b|\bdiscount\b)/i, 'price'],
  [/\b(fuck|shit|bitch|bastard|idiot|stupid|chutiya|madarchod|bhenchod|harami|kutta|saala)\b/i, 'language'],
];

async function writeSupport({ me, parts, body }: Ctx) {
  // The app knows an artisan by id or by page name (slug).
  const key = text(parts[1], 60);
  const { data: a } = await db.from('artisans').select('id, name, visible').eq(UUID.test(key) ? 'id' : 'slug', key).maybeSingle();
  if (!a?.visible) return fail('This artisan isn’t on Pahun yet', 404);
  const id = a.id;
  const words = text(body.body, 800).replace(/\s+/g, ' ');
  const n = words.split(' ').filter(Boolean).length;
  if (n < 45) return fail('Write at least 50 words about what their work means to you');
  if (n > 110) return fail('Please keep it to about 100 words');
  // Only people who know the work: following for a week, or bought from them.
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const [{ data: f }, { data: o }] = await Promise.all([
    db.from('follows').select('created_at').eq('patron_id', me.id).eq('artisan_id', id).lte('created_at', weekAgo).maybeSingle(),
    db.from('orders').select('id').eq('patron_uid', me.id).eq('artisan_uid', id).neq('status', 'awaiting_payment').limit(1),
  ]);
  if (!f && !o?.length) return fail('You can write once you have followed them for a week or bought from them', 403);
  if (await blockedBy(id, me.id)) return fail('This artisan isn’t taking words of support from you.', 403);
  if (!(await takeDailySlot(db, me.id, 'support-write', LIMITS.supportWritesPerDay))) return fail('You have written a lot today. Try again tomorrow.', 429);
  const hold = HOLD.find(([re]) => re.test(words));
  const status = hold ? 'held' : 'pending';
  const { error } = await db.from('support_messages').upsert(
    { artisan_id: id, patron_id: me.id, body: words, status, hold_reason: hold ? hold[1] : null, updated_at: new Date().toISOString() },
    { onConflict: 'artisan_id,patron_id' });
  if (error) throw error;
  if (!hold) {
    const p = await myName(me);
    await pushToUser(db, id, `${p?.name || 'A patron'} wrote about your work`, words.slice(0, 120), { url: '/me/support' }).catch(() => {});
  }
  return json({ status }, 201);
}

async function supportAboutMe({ me }: Ctx) {
  const a = await myArtisan(me);
  if (!a) return fail('Only artisans', 403);
  const { data, error } = await db.from('support_messages').select('id, body, status, updated_at, patron_id')
    .eq('artisan_id', a.id).in('status', ['pending', 'published', 'hidden']).order('updated_at', { ascending: false }).limit(PAGE);
  if (error) throw error;
  const ids = [...new Set((data ?? []).map((m) => m.patron_id))];
  const { data: ps } = ids.length ? await db.from('profiles').select('id, name, city').in('id', ids) : { data: [] };
  const who = new Map((ps ?? []).map((p) => [p.id, p]));
  return json({ messages: (data ?? []).map(({ patron_id, ...m }) => ({ ...m, name: who.get(patron_id)?.name ?? '', city: who.get(patron_id)?.city ?? '' })) });
}

async function decideSupport({ me, parts, body }: Ctx) {
  const id = parts[2];
  if (!UUID.test(id)) return fail('Not found', 404);
  const status = body.action === 'show' ? 'published' : body.action === 'hide' ? 'hidden' : null;
  if (!status) return fail('Choose show or hide');
  const { data, error } = await db.from('support_messages').update({ status, updated_at: new Date().toISOString() })
    .eq('id', id).eq('artisan_id', me.id).in('status', ['pending', 'published', 'hidden']).select('id').maybeSingle();
  if (error) throw error;
  if (!data) return fail('Not found', 404);
  return json({ ok: true, status });
}

/* ---------- delete account ---------- */
async function deleteMe({ me }: Ctx) {
  // Asks to sign in again: the last sign-in must be in the last 10 minutes.
  if (!me.lastSignIn || Date.now() - new Date(me.lastSignIn).getTime() > 10 * 60_000) return fail('Please sign in again, then delete your account', 401);
  const open = ['new', 'packed', 'shipped'];
  const { count } = await db.from('orders').select('id', { count: 'exact', head: true }).in('status', open).or(`patron_uid.eq.${me.id},artisan_uid.eq.${me.id}`);
  if (count) return fail('You have an order on its way. You can delete your account once it is delivered.', 409);
  // Files: the person's uploads in the private bucket.
  const { data: subs } = await db.from('submissions').select('id').eq('artisan_uid', me.id).limit(1000);
  for (const s of subs ?? []) {
    const { data: files } = await db.storage.from('uploads').list(s.id);
    if (files?.length) await db.storage.from('uploads').remove(files.map((f) => `${s.id}/${f.name}`));
  }
  await db.from('submissions').delete().eq('artisan_uid', me.id);
  await db.from('push_tokens').delete().eq('user_id', me.id);
  await db.from('push_log').delete().eq('user_id', me.id);
  // Orders are kept for 8 years for tax law, without the name and phone.
  await db.from('orders').update({ patron_name: null, patron_phone: null, address: null }).eq('patron_uid', me.id);
  await db.from('app_activity').delete().eq('user_id', me.id);
  // The profile photo is in a public bucket: it must go too, or its link keeps working.
  await db.storage.from('avatars').remove([`${me.id}/avatar.jpg`]);
  // Rows kept for staff (meets, invites, class requests) lose the link to the account when it is
  // deleted, but kept a copy of the name: remove that too.
  await Promise.all([
    db.from('city_meets').update({ host_name: '' }).eq('host_id', me.id),
    db.from('artisan_invites').update({ patron_name: '' }).eq('patron_id', me.id),
    db.from('class_requests').update({ artisan_name: '' }).eq('artisan_id', me.id),
  ]);
  const { error } = await db.auth.admin.deleteUser(me.id); // profiles, artisan page, follows, asks go with it
  if (error) throw error;
  await db.from('app_users').delete().eq('id', me.id);
  return json({ ok: true });
}

/* ---------- report and block ---------- */
/** True when `blocker` has blocked `blocked`. */
async function blockedBy(blocker: string, blocked: string) {
  const { data } = await db.from('blocks').select('blocker').eq('blocker', blocker).eq('blocked', blocked).maybeSingle();
  return !!data;
}
const REPORT_KINDS = ['artisan', 'work', 'support', 'thanks', 'ask', 'user'] as const;
const REPORT_REASONS = ['spam', 'abuse', 'inappropriate', 'fake', 'other'] as const;
/** Who a reported thing belongs to, looked up here so the app can't point a report at someone else. */
async function ownerOf(kind: string, id: string): Promise<string | null> {
  if (!UUID.test(id) && kind !== 'artisan') return null;
  const one = async (table: string, col: string, key = 'id') => (await db.from(table).select(col).eq(key, id).maybeSingle()).data as Record<string, string> | null;
  switch (kind) {
    case 'artisan': return (await db.from('artisans').select('id').eq(UUID.test(id) ? 'id' : 'slug', id).maybeSingle()).data?.id ?? null;
    case 'user': return (await one('profiles', 'id'))?.id ?? null;
    case 'work': return (await one('works', 'artisan_id'))?.artisan_id ?? null;
    case 'support': return (await one('support_messages', 'patron_id'))?.patron_id ?? null;
    case 'thanks': return (await one('thank_notes', 'artisan_id'))?.artisan_id ?? null;
    case 'ask': return (await one('asks', 'patron_id'))?.patron_id ?? null;
  }
  return null;
}
async function report({ me, body }: Ctx) {
  const kind = String(body.kind);
  const reason = String(body.reason);
  const id = text(body.id, 80);
  if (!(REPORT_KINDS as readonly string[]).includes(kind)) return fail('Unknown thing to report');
  if (!(REPORT_REASONS as readonly string[]).includes(reason)) return fail('Pick a reason');
  if (!id) return fail('Nothing to report');
  const owner = await ownerOf(kind, id);
  if (!owner) return fail('Not found', 404);
  if (owner === me.id) return fail('That is yours');
  if (!(await takeDailySlot(db, me.id, 'report', LIMITS.reportsPerUser))) return fail('You have sent many reports today. Our team is looking at them.', 429);
  const { error } = await db.from('reports').upsert(
    { reporter: me.id, kind, target_id: id, target_user: owner, reason, note: text(body.note, 500), status: 'open' },
    { onConflict: 'reporter,kind,target_id' });
  if (error) throw error;
  return json({ ok: true }, 201);
}
async function block({ me, parts, req }: Ctx) {
  const id = parts[1];
  if (!UUID.test(id) || id === me.id) return fail('Person not found', 404);
  if (req.method === 'DELETE') {
    const { error } = await db.from('blocks').delete().eq('blocker', me.id).eq('blocked', id);
    if (error) throw error;
    return json({ ok: true });
  }
  const { data: p } = await db.from('profiles').select('id').eq('id', id).maybeSingle();
  if (!p) return fail('Person not found', 404);
  if (!(await takeDailySlot(db, me.id, 'block', LIMITS.blocksPerUser))) return fail('Try again tomorrow.', 429);
  const { error } = await db.from('blocks').upsert({ blocker: me.id, blocked: id }, { onConflict: 'blocker,blocked', ignoreDuplicates: true });
  if (error) throw error;
  return json({ ok: true }, 201);
}
async function myBlocks({ me }: Ctx) {
  const { data, error } = await db.from('blocks').select('blocked, created_at').eq('blocker', me.id).order('created_at', { ascending: false }).limit(500);
  if (error) throw error;
  const { data: names } = await db.from('profiles').select('id, name').in('id', data.map((r) => r.blocked));
  const nameOf = new Map((names ?? []).map((n) => [n.id, n.name]));
  return json({ blocks: data.map((r) => ({ id: r.blocked, name: nameOf.get(r.blocked) || 'Someone', since: r.created_at })) });
}

/* ---------- app config: feature switches, oldest allowed version ---------- */
let config: { at: number; value: AppConfig } | null = null;
/** Read from the settings table at most once a minute per server, so a switch takes effect within a minute. */
async function appConfig(): Promise<AppConfig> {
  if (config && Date.now() - config.at < 60_000) return config.value;
  const { data, error } = await db.rpc('app_config');
  const value: AppConfig = !error && data ? data as AppConfig : { api: 1, features: {}, minAppVersion: '0.0.0' };
  config = { at: Date.now(), value };
  return value;
}

/** A repeat of a POST with the same Idempotency-Key gets the first answer back instead of acting again. */
async function once(me: Caller, req: Request, route: string, run: () => Promise<Response>): Promise<Response> {
  const key = (req.headers.get('X-Idempotency-Key') ?? '').trim();
  if (!RETRY_SAFE.has(route) || key.length < 8 || key.length > 64) return run();
  const { data: seen } = await db.from('idempotency_keys').select('status, body').eq('user_id', me.id).eq('key', key).maybeSingle();
  if (seen) return json(seen.body, seen.status);
  const res = await run();
  if (res.status < 500) {
    const body = await res.clone().json().catch(() => ({}));
    await db.from('idempotency_keys').upsert({ user_id: me.id, key, route, status: res.status, body }, { onConflict: 'user_id,key', ignoreDuplicates: true });
  }
  return res;
}

/* ---------- router ---------- */
/** "/artisans/<id>/follow" -> "/artisans/:id/follow": the one variable part of each route. */
function routeOf(p: string[]) {
  const q = [...p];
  if ((q[0] === 'artisans' || q[0] === 'orders' || q[0] === 'shipments') && q.length === 3) q[1] = ':id';
  if ((q[0] === 'connections' || q[0] === 'asks' || q[0] === 'blocks') && q.length === 2) q[1] = ':id';
  if (q[0] === 'meets' && q.length === 3) q[1] = ':id';
  if (q[0] === 'artisan' && q[1] === 'orders' && q.length === 4) q[2] = ':id';
  if (q[0] === 'artisan' && q[1] === 'support' && q.length === 3) q[2] = ':id';
  return '/' + q.join('/');
}

Deno.serve(serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  const url = new URL(req.url);
  const parts = stripVersion(url.pathname.replace(/^.*?\/api(?=\/|$)/, '').split('/').filter(Boolean));
  const route = `${req.method} ${routeOf(parts)}`;
  try {
    if (route === 'GET /health') return json({ ok: true });
    const cfg = await appConfig();
    if (route === 'GET /config') return json(cfg);
    if (tooOld(req.headers.get('X-App-Version'), cfg.minAppVersion)) return json({ error: 'Please update Pahun to keep going', update: true }, 426);
    const off = switchedOff(route, cfg.features);
    if (off) return fail('This is switched off for a little while. Please try again later.', 503);
    if (route === 'GET /artisans') return await listArtisans(url.searchParams);
    if (route === 'POST /go') return await go(req);
    if (route === 'POST /ops/stall-link') return await stallLink(req); // checks staff itself; takes a photo, so a bigger body

    const me = await caller(req);
    if (!me) return fail('Please sign in', 401);
    let body: Record<string, unknown> = {};
    if (req.method !== 'GET') {
      const raw = await req.text();
      if (raw.length > 64_000) return fail('Request too large', 413);
      body = raw ? JSON.parse(raw) : {};
      if (!body || typeof body !== 'object' || Array.isArray(body)) return fail('Send JSON');
    }
    const ctx: Ctx = { req, me, parts, body, q: url.searchParams };
    return await once(me, req, route, () => handle(route, ctx));
  } catch (e) {
    if (e instanceof SyntaxError) return fail('Send JSON');
    return serverError(route, e);
  }
}));

async function handle(route: string, ctx: Ctx): Promise<Response> {
  const { req, me, body } = ctx;
  switch (route) {
    case 'POST /me/push-token': case 'DELETE /me/push-token': return await pushToken(ctx);
    case 'POST /artisans/:id/follow': case 'DELETE /artisans/:id/follow': return await follow(ctx);
    case 'GET /me/following': return await following(ctx);
    case 'GET /artisan/followers': return await followers(ctx);
    case 'POST /artisan/notify-followers': return await notifyFollowers(ctx);
    case 'POST /connections/:id': case 'DELETE /connections/:id': return await connection(ctx);
    case 'GET /me/connections': return await connections(ctx);
    case 'POST /artisans/:id/asks': return await newAsk(ctx);
    case 'GET /me/asks': return await myAsks(ctx);
    case 'PATCH /asks/:id': return await answerAsk(ctx);
    case 'POST /orders': return await createOrder(ctx);
    case 'POST /payments/verify': return await verifyPayment(ctx);
    case 'GET /me/orders': return await myOrders(ctx, false);
    case 'GET /artisan/orders': return await myOrders(ctx, true);
    case 'POST /orders/:id/confirm-delivery': return await confirmDelivery(ctx);
    case 'POST /artisan/orders/:id/packed': return await packed(ctx);
    case 'POST /artisan/orders/:id/ship': return await ship(ctx);
    case 'GET /shipments/:id/track': return await track(ctx);
    case 'POST /classes/request': return await classRequest(ctx);
    case 'GET /meets': return await listMeets(ctx);
    case 'POST /meets': return await newMeet(ctx);
    case 'POST /meets/:id/rsvp': case 'DELETE /meets/:id/rsvp': return await rsvp(ctx);
    case 'POST /invites': return await inviteArtisan(ctx);
    case 'POST /share-links': return await shareLink(ctx);
    case 'POST /referrals': return await newReferral(ctx);
    case 'GET /me/referrals': return await myReferrals(ctx);
    case 'POST /artisan/thanks': return await sendThanks(ctx);
    case 'POST /artisans/:id/support': return await writeSupport(ctx);
    case 'GET /artisan/support': return await supportAboutMe(ctx);
    case 'POST /artisan/support/:id': return await decideSupport(ctx);
    case 'POST /reports': return await report(ctx);
    case 'POST /blocks/:id': case 'DELETE /blocks/:id': return await block(ctx);
    case 'GET /me/blocks': return await myBlocks(ctx);
    case 'DELETE /me': return await deleteMe(ctx);
    case 'GET /me/export': return await exportMe(me);
    case 'GET /me/privacy': return await myPrivacyRequests(me);
    case 'POST /me/privacy': return await newPrivacyRequest(me, body);
    case 'POST /stall/claim': return await stallClaim(req, me, body);
    default: return fail('Not found', 404);
  }
}
