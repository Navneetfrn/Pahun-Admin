/**
 * Artisan uploads from the app (Supabase Edge Function `submit`). Everything lands in the
 * admin panel's review queue as "pending"; nothing reaches patrons until staff publish it.
 *
 * POST { craft?, lang?, title, story?, price?, mode?, tell?, photos: dataUrl[] }  (signed in)
 *   -> { id, status: "pending" }
 *
 * The artisan is the signed-in person (never a name or id the phone sends). Limits: up to
 * 6 photos of 5 MB, checked by their real content; 20 uploads per artisan a day.
 */
import { caller, service } from '../_shared/auth.ts';
import { decodeUpload } from '../_shared/files.ts';
import { fail, json, preflight, serve, serverError, text } from '../_shared/http.ts';
import { LIMITS, takeDailySlot } from '../_shared/limits.ts';

const db = service();

Deno.serve(serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== 'POST') return fail('Use POST', 405);
  try {
    const me = await caller(req);
    if (!me) return fail('Please sign in', 401);
    const raw = await req.text();
    if (raw.length > 6 * 7_000_000) return fail('Too many or too large photos', 413);
    const b = JSON.parse(raw || 'null');
    if (!b || typeof b !== 'object') return fail('Send JSON');
    const { data: p } = await db.from('profiles').select('name, role').eq('id', me.id).single();
    const { data: a } = await db.from('artisans').select('name').eq('id', me.id).maybeSingle();
    if (p?.role !== 'artisan' && !a) return fail('Only artisan accounts can upload work', 403);
    const title = text(b.title, 200);
    const photos: unknown[] = Array.isArray(b.photos) ? b.photos.slice(0, 6) : [];
    if (!title || !photos.length) return fail('Add a photo and a title');
    if (!(await takeDailySlot(db, me.id, 'upload', LIMITS.uploadsPerArtisan))) return fail('Too many uploads today. Please try again tomorrow.', 429);

    const id = crypto.randomUUID();
    const files = photos.map((ph) => decodeUpload(ph, { maxBytes: 5 * 1024 * 1024 }));
    const bad = files.find((f) => 'error' in f);
    if (bad && 'error' in bad) return fail(bad.error);
    const paths: string[] = [];
    for (const [i, f] of files.entries()) {
      if ('error' in f) continue;
      const path = `${id}/${i + 1}.${f.kind.ext}`;
      const { error } = await db.storage.from('uploads').upload(path, f.bytes, { contentType: f.kind.mime });
      if (error) throw error;
      paths.push(path);
    }
    const price = Math.round(Number(b.price));
    const original = { title, story: text(b.story, 4000), price: price >= 50 && price <= 2_000_000 ? price : null, mode: text(b.mode, 40) || null, photos: paths };
    const { error } = await db.from('submissions').insert({
      id, artisan_uid: me.id, artisan_id: me.id, artisan_name: a?.name || p?.name || 'Artisan',
      craft: text(b.craft, 80) || null, lang: text(b.lang, 20) || null, original, clean: { ...original, photos: [...paths] }, tell: b.tell !== false,
    });
    if (error) throw error;
    return json({ id, status: 'pending' });
  } catch (e) {
    if (e instanceof SyntaxError) return fail('Send JSON');
    return serverError('submit', e);
  }
}));
