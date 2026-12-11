/**
 * Partner applications from the app or the website (Supabase Edge Function `apply`).
 * Everything lands on the admin's Partners page as "waiting"; nobody is approved here.
 *
 * POST {
 *   type: 'artisan' | 'delivery' | 'agent' | 'advertiser' | 'retailer' | 'collective',
 *   name, phone, email?, org?, city?, state?, about?,
 *   details?: { [field]: string },               // answers for that partner type
 *   payout?: { method: 'UPI' | 'Bank', upi?, holder?, account?, ifsc? },
 *   docs?: { label, file: dataUrl }[],            // up to 4 images or PDFs, 6 MB each
 *   source?: 'app' | 'website'
 * } -> { id, status: "pending" }
 *
 * Open to the public like a sign-up form, with limits: 3 applications per phone number a day.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { cors, fail, json } from '../_shared/http.ts';

const service = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
const TYPES = ['artisan', 'delivery', 'agent', 'advertiser', 'retailer', 'collective'];
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('Use POST', 405);
  try {
    const b = await req.json().catch(() => null);
    if (!b) return fail('Send JSON');
    const type = text(b.type, 20);
    const name = text(b.name, 100);
    const phone = text(b.phone, 20).replace(/[^\d+]/g, '');
    if (!TYPES.includes(type)) return fail('Choose what kind of partner you are');
    if (!name) return fail('Add your name');
    if (phone.replace(/\D/g, '').length < 10) return fail('Add a phone number we can call');

    const since = new Date(Date.now() - 86_400_000).toISOString();
    const { count } = await service.from('partners').select('id', { count: 'exact', head: true }).eq('phone', phone).gte('created_at', since);
    if ((count ?? 0) >= 3) return fail('We already have your application. Our team will call you.', 429);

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
      const m = /^data:(image\/jpeg|image\/png|image\/webp|application\/pdf);base64,([A-Za-z0-9+/=]+)$/.exec(String(d?.file));
      if (!m) return fail('Papers must be photos (JPEG, PNG, WebP) or PDF');
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      if (bytes.length > 6 * 1024 * 1024) return fail('Each file must be under 6 MB');
      const path = `partners/${id}/${i + 1}.${EXT[m[1]]}`;
      const { error } = await service.storage.from('uploads').upload(path, bytes, { contentType: m[1] });
      if (error) throw error;
      docs.push({ path, label: text(d.label, 60) || `Document ${i + 1}` });
    }

    const { error } = await service.from('partners').insert({
      id,
      type,
      name,
      phone,
      email: text(b.email, 120).toLowerCase() || null,
      org: text(b.org, 120) || null,
      city: text(b.city, 80) || null,
      state: text(b.state, 60) || null,
      about: text(b.about, 2000) || null,
      details,
      docs,
      payout,
      source: b.source === 'website' ? 'website' : 'app',
    });
    if (error) throw error;
    return json({ id, status: 'pending' });
  } catch (e) {
    console.error(e);
    return fail('Could not send the application. Please try again.', 500);
  }
});
