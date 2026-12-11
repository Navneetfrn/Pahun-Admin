/**
 * Artisan uploads from the app (Supabase Edge Function `submit`). Everything lands in the
 * admin panel's review queue as "pending"; nothing reaches patrons until staff publish it.
 *
 * POST { artisanId, artisanName, craft?, lang?, title, story?, price?, mode?, tell?, photos: dataUrl[] }
 *   -> { id, status: "pending" }
 *
 * Artisans do not sign in to Supabase yet (the app's own OTP sign-in runs on the Pahun API),
 * so this endpoint is open to the app. Limits keep it from being misused: up to 10 photos of
 * 6 MB, and 20 uploads per artisan per day. Once artisan sign-in moves to Supabase Auth, check
 * the caller here.
 */
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { cors, fail, json } from '../_shared/http.ts';

const service = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('Use POST', 405);
  try {
    const b = await req.json().catch(() => null);
    if (!b) return fail('Send JSON');
    const artisanId = text(b.artisanId, 60).toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const artisanName = text(b.artisanName, 80);
    const title = text(b.title, 200);
    const photos: string[] = Array.isArray(b.photos) ? b.photos.slice(0, 10) : [];
    if (!artisanId || !artisanName) return fail('Missing artisan');
    if (!title || !photos.length) return fail('Add a photo and a title');

    const since = new Date(Date.now() - 86_400_000).toISOString();
    const { count } = await service.from('submissions').select('id', { count: 'exact', head: true }).eq('artisan_id', artisanId).gte('created_at', since);
    if ((count ?? 0) >= 20) return fail('Too many uploads today. Please try again tomorrow.', 429);

    const id = crypto.randomUUID();
    const paths: string[] = [];
    for (const [i, p] of photos.entries()) {
      const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(p));
      if (!m) return fail('Photos must be JPEG, PNG or WebP');
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      if (bytes.length > 6 * 1024 * 1024) return fail('Each photo must be under 6 MB');
      const path = `${id}/${i + 1}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
      const { error } = await service.storage.from('uploads').upload(path, bytes, { contentType: `image/${m[1]}` });
      if (error) throw error;
      paths.push(path);
    }

    const original = { title, story: text(b.story, 4000), price: Number(b.price) || null, mode: text(b.mode, 40) || null, photos: paths };
    const { error } = await service.from('submissions').insert({
      id,
      artisan_id: artisanId,
      artisan_name: artisanName,
      craft: text(b.craft, 80) || null,
      lang: text(b.lang, 20) || null,
      original,
      clean: { ...original, photos: [...paths] },
      tell: b.tell !== false,
    });
    if (error) throw error;
    return json({ id, status: 'pending' });
  } catch (e) {
    console.error(e);
    return fail('Could not save the upload. Please try again.', 500);
  }
});
