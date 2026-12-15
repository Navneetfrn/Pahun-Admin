/**
 * Partner applications from the app or the website (Supabase Edge Function `apply`).
 * Everything lands on the admin's Partners & approvals page as "waiting"; nobody is approved here.
 *
 * POST {
 *   type: 'artisan' | 'delivery' | 'agent' | 'advertiser' | 'retailer' | 'collective',
 *   name, phone, email?, org?, city?, state?, about?,
 *   details?: { [field]: string },               // answers for that partner type
 *   payout?: { method: 'UPI' | 'Bank', upi?, holder?, account?, ifsc? },
 *   docs?: { label, file: dataUrl }[],            // up to 4 photos or PDFs, 5 MB each, checked by content
 *   source?: 'app' | 'website', captcha?: string  // anyone not signed in must pass Cloudflare Turnstile
 * } -> { id, status: "pending" }
 *
 * Open like a sign-up form, with a robot check for anyone not signed in, and limits: 3 a day per phone, 10 a day per internet address,
 * 5,000 a day for the whole project. If the person is signed in to the app, the application
 * is linked to their account, and approving an artisan puts their page live.
 */
import { caller, service } from '../_shared/auth.ts';
import { decodeUpload } from '../_shared/files.ts';
import { clientIp, fail, json, preflight, serve, serverError, text } from '../_shared/http.ts';
import { LIMITS, takeDailySlot } from '../_shared/limits.ts';
import { humanCheck } from '../_shared/turnstile.ts';
import { phoneDigits } from '../_shared/phone.ts';

const db = service();
const TYPES = ['artisan', 'delivery', 'agent', 'advertiser', 'retailer', 'collective'];
const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'artisan';

Deno.serve(serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return fail('Use POST', 405);
  try {
    const raw = await req.text();
    if (raw.length > 4 * 7_000_000 + 100_000) return fail('Files too large', 413);
    const b = JSON.parse(raw || 'null');
    if (!b || typeof b !== 'object') return fail('Send JSON');
    const ip = clientIp(req);
    const me = await caller(req);
    const website = b.source === 'website' || !!req.headers.get('Origin');
    // Everyone passes the robot check except a signed-in person (the sign-in is the check). Before,
    // leaving out the Origin header skipped it (audit L2). The app doesn't send applications today.
    if (!me && !(await humanCheck(b.captcha, ip))) return fail('Please tick “I’m not a robot” and try again', 403);

    const type = text(b.type, 20);
    const name = text(b.name, 100);
    const phone = text(b.phone, 20).replace(/[^\d+]/g, '');
    if (!TYPES.includes(type)) return fail('Choose what kind of partner you are');
    if (!name) return fail('Add your name');
    if (phone.replace(/\D/g, '').length < 10) return fail('Add a phone number we can call');
    if (!(await takeDailySlot(db, ip, 'apply-ip', LIMITS.applyPerIp, LIMITS.applyProject))) return fail('Too many applications today. Please try tomorrow.', 429);
    if (!(await takeDailySlot(db, phoneDigits(phone) ?? phone.replace(/\D/g, ''), 'apply-phone', LIMITS.applyPerPhone))) return fail('We already have your application. Our team will call you.', 429);

    const details: Record<string, string> = {};
    if (b.details && typeof b.details === 'object') {
      for (const [k, v] of Object.entries(b.details).slice(0, 30)) {
        const key = k.replace(/[^a-zA-Z0-9]/g, '').slice(0, 30);
        if (key) details[key] = text(v, 1000);
      }
    }
    let payout: Record<string, string> | null = null;
    if (b.payout && typeof b.payout === 'object') {
      const method = b.payout.method === 'Bank' ? 'Bank' : 'UPI';
      payout = { method, upi: text(b.payout.upi, 80), holder: text(b.payout.holder, 100), account: text(b.payout.account, 30).replace(/\D/g, ''), ifsc: text(b.payout.ifsc, 11).toUpperCase() };
      if (!payout.upi && !payout.account) payout = null;
    }

    const id = crypto.randomUUID();
    const docs: { path: string; label: string }[] = [];
    for (const [i, d] of (Array.isArray(b.docs) ? b.docs.slice(0, 4) : []).entries()) {
      const f = decodeUpload(d?.file, { maxBytes: 5 * 1024 * 1024, allowPdf: true });
      if ('error' in f) return fail(f.error);
      const path = `partners/${id}/${i + 1}.${f.kind.ext}`;
      const { error } = await db.storage.from('uploads').upload(path, f.bytes, { contentType: f.kind.mime });
      if (error) throw error;
      docs.push({ path, label: text(d.label, 60) || `Document ${i + 1}` });
    }

    const { error } = await db.from('partners').insert({
      id, type, name, phone,
      email: text(b.email, 120).toLowerCase() || null, org: text(b.org, 120) || null,
      city: text(b.city, 80) || null, state: text(b.state, 60) || null, about: text(b.about, 2000) || null,
      details, docs, payout, source: website ? 'website' : 'app', user_id: me?.id ?? null,
    });
    if (error) throw error;

    // An artisan applying from the app gets their page made now, hidden until staff approve.
    if (type === 'artisan' && me) {
      const { data: has } = await db.from('artisans').select('id').eq('id', me.id).maybeSingle();
      if (!has) {
        await db.from('artisans').insert({
          id: me.id, slug: `${slugify(name)}-${id.slice(0, 4)}`, name, craft: text(details.craft, 60) || null,
          village: text(details.village ?? b.city, 80) || null, state: text(b.state, 60) || null, bio: text(b.about, 2000) || null,
        });
      }
    }
    return json({ id, status: 'pending' });
  } catch (e) {
    if (e instanceof SyntaxError) return fail('Send JSON');
    return serverError('apply', e);
  }
}));
