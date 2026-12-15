/**
 * QR stickers at a mela stall: staff link a pre-printed sticker to an artisan in one step.
 *
 *   POST /ops/stall-link  staff with the 2-step code only
 *     { code, name, phone, craft?, village?, state?, stall?, photo? (data: URL, JPEG/PNG/WebP, under 1 MB),
 *       move? (true = take the sticker off the artisan it is linked to now) }
 *     -> { code, number, artisan: { id, slug, name }, created }
 *
 * Makes the artisan's account from their phone number (they sign in later with the usual phone
 * code), their page (live straight away: staff met them at their stall; the "verified" badge
 * waits for the usual partner checks), a partner application for the papers, and links the
 * sticker. Safe to send twice: the offline queue on the ops page resends anything whose reply
 * was lost, and a second send finds the same account and the same link.
 */
import { asCaller, callerIsOps, service } from '../_shared/auth.ts';
import { decodeUpload } from '../_shared/files.ts';
import { fail, json, serverError, text } from '../_shared/http.ts';
import { LIMITS, takeDailySlot } from '../_shared/limits.ts';
import { phoneDigits } from '../_shared/phone.ts';

const db = service();
const CODE = /^[A-HJ-KM-NP-Z2-9]{6}$/;
const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'artisan';

export async function stallLink(req: Request) {
  try {
    if (!(await callerIsOps(req))) return fail('Sign in with your authenticator code first', 401);
    const { data: u } = await asCaller(req).auth.getUser();
    const staff = u.user?.email ?? 'staff';
    const raw = await req.text();
    if (raw.length > 1_500_000) return fail('The photo is too big. Take it again.', 413);
    const b = JSON.parse(raw || '{}');
    if (!b || typeof b !== 'object' || Array.isArray(b)) return fail('Send JSON');

    const code = text(b.code, 6).toUpperCase();
    const name = text(b.name, 80);
    const phone = phoneDigits(b.phone);
    const craft = text(b.craft, 60) || null;
    const village = text(b.village, 80) || null;
    const state = text(b.state, 60) || null;
    const stall = text(b.stall, 20) || null;
    if (!CODE.test(code)) return fail('That isn’t a Pahun sticker code');
    if (!name) return fail('Add the artisan’s name');
    if (!phone) return fail('Add their 10-digit mobile number');
    if (!(await takeDailySlot(db, staff, 'stall-link', LIMITS.stallLinksPerStaff))) return fail('That is a lot of stalls for one day. Ask the owner to raise the limit.', 429);

    const { data: sticker } = await db.from('stall_codes').select('code, number, batch, artisan_id').eq('code', code).maybeSingle();
    if (!sticker) return fail('No sticker with that code. Is it one of ours?', 404);

    // 1. The account: an existing one with this phone, or a new artisan account.
    let created = false;
    let { data: prof } = await db.from('profiles').select('id, role, name').eq('phone', phone).maybeSingle();
    if (!prof) {
      const { data: nu, error } = await db.auth.admin.createUser({ phone: `+${phone}`, phone_confirm: true, user_metadata: { role: 'artisan', name } });
      if (error && !/already|exists|registered/i.test(error.message)) throw error;
      if (nu?.user) created = true;
      ({ data: prof } = await db.from('profiles').select('id, role, name').eq('phone', phone).maybeSingle());
      if (!prof && nu?.user) prof = { id: nu.user.id, role: 'artisan', name };
      if (!prof) return fail('Could not make the account. Try again.', 500);
    }
    const id = prof.id as string;

    // 2. Sticker already on another stall? Only move it when staff say so.
    if (sticker.artisan_id && sticker.artisan_id !== id && !b.move) {
      const { data: other } = await db.from('artisans').select('name').eq('id', sticker.artisan_id).maybeSingle();
      return json({ error: `Sticker #${String(sticker.number).padStart(3, '0')} is already linked to ${other?.name ?? 'another artisan'}.`, linkedTo: other?.name ?? null }, 409);
    }
    await db.from('profiles').update({ role: 'artisan', ...(prof.name ? {} : { name }) }).eq('id', id);

    // 3. Their page. An artisan who already has one keeps what they wrote; blanks are filled in.
    const { data: page } = await db.from('artisans').select('id, slug, name, craft, village, state, visible').eq('id', id).maybeSingle();
    let slug = page?.slug as string | undefined;
    if (!page) {
      slug = slugify(name);
      const { data: taken } = await db.from('artisans').select('id').eq('slug', slug).maybeSingle();
      if (taken) slug = `${slug}-${id.slice(0, 4)}`;
      const { error } = await db.from('artisans').insert({ id, slug, name, craft, village, state, visible: true });
      if (error) throw error;
    } else {
      await db.from('artisans').update({
        visible: true, craft: page.craft ?? craft, village: page.village ?? village, state: page.state ?? state,
      }).eq('id', id);
    }

    // 4. The photo taken at the stall becomes their profile picture.
    if (b.photo) {
      const f = decodeUpload(b.photo, { maxBytes: 1024 * 1024 });
      if ('error' in f) return fail(f.error);
      const path = `${id}/avatar.jpg`;
      const { error } = await db.storage.from('avatars').upload(path, f.bytes, { contentType: f.kind.mime, upsert: true });
      if (error) throw error;
      const now = new Date();
      const url = `${Deno.env.get('SUPABASE_URL')}/storage/v1/object/public/avatars/${path}?v=${now.getTime()}`;
      await db.from('profiles').update({ avatar_at: now.toISOString() }).eq('id', id);
      await db.from('artisans').update({ avatar: url }).eq('id', id);
    }

    // 5. A partner application, so the usual checks (ID, payout account) happen later.
    const number = String(sticker.number).padStart(3, '0');
    const where = [sticker.batch, stall ? `stall ${stall}` : ''].filter(Boolean).join(', ');
    const { data: app } = await db.from('partners').select('id').eq('user_id', id).eq('type', 'artisan').limit(1);
    if (!app?.length) {
      const { error } = await db.from('partners').insert({
        type: 'artisan', status: 'pending', source: 'staff', user_id: id, name, phone, state,
        details: { craft: craft ?? '', village: village ?? '', stall: stall ?? '', sticker: number },
        staff_note: `Joined at the stall${where ? ` (${where})` : ''}, QR sticker #${number}, by ${staff}.`,
      });
      if (error) throw error;
    }

    // 6. Link the sticker.
    const { error } = await db.from('stall_codes').update({ artisan_id: id, stall, linked_at: new Date().toISOString(), linked_by: staff }).eq('code', code);
    if (error) throw error;
    return json({ code, number: sticker.number, artisan: { id, slug, name: page?.name ?? name }, created });
  } catch (e) {
    if (e instanceof SyntaxError) return fail('Send JSON');
    return serverError('stall-link', e);
  }
}
