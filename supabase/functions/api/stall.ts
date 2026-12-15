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
    // Sign-in stores the number as 91XXXXXXXXXX; older rows may carry a '+'. Match either.
  const byPhone = () => db.from('profiles').select('id, role, name').in('phone', [phone, `+${phone}`]).limit(1).maybeSingle();
  let { data: prof } = await byPhone();
    if (!prof) {
      const { data: nu, error } = await db.auth.admin.createUser({ phone: `+${phone}`, phone_confirm: true, user_metadata: { role: 'artisan', name } });
      if (error && !/already|exists|registered/i.test(error.message)) throw error;
      if (nu?.user) created = true;
      ({ data: prof } = await byPhone());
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

    // 6. Link the sticker. Without "move", only if it is still free or already theirs, so two
    // staff phones linking the same sticker at once can't both win.
    let link = db.from('stall_codes').update({ artisan_id: id, stall, linked_at: new Date().toISOString(), linked_by: staff }).eq('code', code);
    if (!b.move) link = link.or(`artisan_id.is.null,artisan_id.eq.${id}`);
    const { data: won, error } = await link.select('code').maybeSingle();
    if (error) throw error;
    if (!won) return json({ error: `Sticker #${number} was just linked to another artisan.`, linkedTo: null }, 409);
    return json({ code, number: sticker.number, artisan: { id, slug, name: page?.name ?? name }, created });
  } catch (e) {
    if (e instanceof SyntaxError) return fail('Send JSON');
    return serverError('stall-link', e);
  }
}

/**
 * POST /stall/claim  { code, stall?, craft?, village?, state? }  a signed-in artisan scans the
 * sticker on their own stall with the app and it becomes theirs. For melas with many helpers
 * signing artisans up, so staff don't have to link each one. Only a sticker nobody has yet; one
 * sticker per artisan (staff can move or add more from the ops page). Makes the artisan's page
 * public and a partner application for the usual checks, like a staff link does.
 */
export async function stallClaim(req: Request, me: { id: string }, b: Record<string, unknown>) {
  const code = text(b.code, 8).toUpperCase();
  if (!CODE.test(code)) return fail('That isn’t a Pahun sticker. Scan the QR code on your Pahun board.');
  if (!(await takeDailySlot(db, me.id, 'stall-claim', LIMITS.stallClaimsPerArtisan))) return fail('Too many tries today. Ask the Pahun team at the mela.', 429);
  const { data: sticker } = await db.from('stall_codes').select('code, number, batch, artisan_id').eq('code', code).maybeSingle();
  if (!sticker) return fail('That isn’t a Pahun sticker. Scan the QR code on your Pahun board.', 404);
  const number = String(sticker.number).padStart(3, '0');
  if (sticker.artisan_id && sticker.artisan_id !== me.id) return fail(`Sticker #${number} already belongs to another artisan. Ask the Pahun team for a new one.`, 409);

  const { data: prof } = await db.from('profiles').select('id, role, name, phone, state').eq('id', me.id).maybeSingle();
  if (!prof || prof.role !== 'artisan') return fail('Only artisan accounts can link a stall sticker.', 403);
  if (!prof.name?.trim()) return fail('Add your name to your profile first.');
  // A sticker puts a page live before staff review it, so only accounts with a verified mobile number.
  if (!prof.phone) return fail('Sign in with your mobile number to link a stall sticker.', 403);
  const { data: apps } = await db.from('partners').select('id, status').eq('user_id', me.id).eq('type', 'artisan').limit(1);
  if (apps?.[0] && ['rejected', 'suspended'].includes(apps[0].status)) return fail('Your Pahun page is paused. Please talk to the Pahun team.', 403);
  if (!sticker.artisan_id) {
    const { count } = await db.from('stall_codes').select('code', { count: 'exact', head: true }).eq('artisan_id', me.id);
    if ((count ?? 0) > 0) return fail('You already have a Pahun sticker. Ask the Pahun team if you need another one.', 409);
  }

  const craft = text(b.craft, 60) || null, village = text(b.village, 80) || null, state = text(b.state, 60) || prof.state || null, stall = text(b.stall, 20) || null;
  // 1. The page row must exist before the sticker can point at it; a new one starts hidden.
  const { data: page } = await db.from('artisans').select('id, slug, name, craft, village, state').eq('id', me.id).maybeSingle();
  let slug = page?.slug as string | undefined;
  if (!page) {
    slug = slugify(prof.name);
    const { data: taken } = await db.from('artisans').select('id').eq('slug', slug).maybeSingle();
    if (taken) slug = `${slug}-${me.id.slice(0, 4)}`;
    const { error } = await db.from('artisans').insert({ id: me.id, slug, name: prof.name.trim().slice(0, 80), craft, village, state, visible: false });
    if (error) throw error;
  }
  // 2. Take the sticker, only if still free (or already theirs): two phones scanning the same
  // sticker can't both win, and the one that loses changes nothing else.
  const { data: won, error } = await db.from('stall_codes')
    .update({ artisan_id: me.id, stall: stall ?? undefined, linked_at: new Date().toISOString(), linked_by: 'artisan (in the app)' })
    .eq('code', code).or(`artisan_id.is.null,artisan_id.eq.${me.id}`).select('number').maybeSingle();
  if (error) throw error;
  if (!won) return fail(`Sticker #${number} was just linked to someone else. Ask the Pahun team.`, 409);
  // 3. Now the page goes live, and a partner application is made for the usual checks.
  await db.from('artisans').update({
    visible: true, craft: page?.craft ?? craft, village: page?.village ?? village, state: page?.state ?? state,
  }).eq('id', me.id);
  if (!apps?.length) {
    const { error } = await db.from('partners').insert({
      type: 'artisan', status: 'pending', source: 'app', user_id: me.id, name: prof.name.trim(), phone: prof.phone, state,
      details: { craft: craft ?? '', village: village ?? '', stall: stall ?? '', sticker: number },
      staff_note: `Linked QR sticker #${number} themselves in the app${sticker.batch ? ` (${sticker.batch})` : ''}.`,
    });
    if (error) throw error;
  }
  return json({ code, number: sticker.number, artisan: { id: me.id, slug, name: page?.name ?? prof.name } });
}
