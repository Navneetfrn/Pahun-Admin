/**
 * The person's rights under India's DPDP Act, from the app (Profile > Help & account > Your data).
 *
 *   GET  /me/export    everything Pahun holds about the caller, as JSON, with who it is shared
 *                      with. Recorded as an access request that is already done. 3 a day.
 *   GET  /me/privacy   the caller's own privacy requests, newest first (50)
 *   POST /me/privacy   { kind: correct | erase | withdraw | nominate | complain, note?,
 *                        nomineeName?, nomineeContact? }  -> a request staff answer by its due date
 *
 * Erasing the account itself is DELETE /me (needs a fresh sign-in); an "erase" request here is for
 * when someone wants part of their data removed, or cannot use the app's Delete button.
 */
import { type Caller, service } from '../_shared/auth.ts';
import { fail, json, text } from '../_shared/http.ts';
import { LIMITS, takeDailySlot } from '../_shared/limits.ts';

const db = service();

/** Tables that hold a person's data, and the column that names them. Staff-only tables are left out. */
const MINE: [table: string, column: string][] = [
  ['profiles', 'id'],
  ['artisans', 'id'],
  ['works', 'artisan_id'],
  ['submissions', 'artisan_uid'],
  ['follows', 'patron_id'],
  ['connections', 'user_id'],
  ['asks', 'patron_id'],
  ['orders', 'patron_uid'],
  ['checkouts', 'patron_uid'],
  ['share_links', 'patron_id'],
  ['artisan_referrals', 'patron_id'],
  ['artisan_invites', 'patron_id'],
  ['support_messages', 'patron_id'],
  ['thank_notes', 'patron_id'],
  ['city_meets', 'host_id'],
  ['city_meet_rsvps', 'user_id'],
  ['class_requests', 'artisan_id'],
  ['patron_stats', 'patron_id'],
  ['point_events', 'patron_id'],
  ['blocks', 'blocker'],
  ['reports', 'reporter'],
  ['privacy_requests', 'user_id'],
];
/** Rows about the artisan that patrons made (their orders, asks and words of support). */
const ABOUT_ME: [table: string, column: string][] = [
  ['orders', 'artisan_uid'],
  ['asks', 'artisan_id'],
  ['support_messages', 'artisan_id'],
  ['thank_notes', 'artisan_id'],
];

/** Who else processes the data, as the privacy notice lists them (pahun.in/privacy.html). */
const SHARED_WITH = [
  { who: 'Supabase', why: 'database, sign-in and files', where: 'India (Mumbai)' },
  { who: 'Razorpay', why: 'payments and payouts', where: 'India' },
  { who: 'Shiprocket and its couriers', why: 'delivery: name, address and phone only', where: 'India' },
  { who: 'MSG91', why: 'sign-in codes by SMS', where: 'India' },
  { who: 'Apple, Google and Expo', why: 'delivering notifications', where: 'USA' },
  { who: 'Resend', why: 'emails from Pahun', where: 'USA' },
  { who: 'Cloudflare', why: '"I\'m not a robot" checks on the website', where: 'USA' },
  { who: 'Anthropic', why: 'helps staff tidy and translate artisan uploads; phone numbers and links removed first', where: 'USA' },
];

const KINDS = ['correct', 'erase', 'withdraw', 'nominate', 'complain'] as const;

export async function exportMe(me: Caller) {
  if (!(await takeDailySlot(db, me.id, 'export', LIMITS.exportsPerUser))) return fail('You can download your data 3 times a day. Try again tomorrow.', 429);
  const pick = async (table: string, column: string) => {
    const { data, error } = await db.from(table).select('*').eq(column, me.id).limit(1000);
    return error ? [] : data ?? [];
  };
  const mine: Record<string, unknown[]> = {};
  for (const [t, c] of MINE) {
    const rows = await pick(t, c);
    if (rows.length) mine[t] = rows;
  }
  const aboutMe: Record<string, unknown[]> = {};
  if (mine.artisans) {
    for (const [t, c] of ABOUT_ME) {
      const rows = await pick(t, c);
      if (rows.length) aboutMe[t] = rows;
    }
  }
  const { data: days } = await db.from('app_activity').select('day').eq('user_id', me.id).order('day', { ascending: false }).limit(400);
  const { data: u } = await db.auth.admin.getUserById(me.id);
  const account = u?.user && {
    id: u.user.id, phone: u.user.phone || null, email: u.user.email || null,
    created_at: u.user.created_at, last_sign_in_at: u.user.last_sign_in_at,
    sign_in_methods: (u.user.identities ?? []).map((i) => i.provider),
    consent: { privacy_version: u.user.user_metadata?.privacy_version ?? null, agreed_at: u.user.user_metadata?.privacy_agreed_at ?? null },
  };
  await db.from('privacy_requests').insert({ user_id: me.id, kind: 'access', note: 'Downloaded in the app', status: 'done', handled_by: 'app', handled_at: new Date().toISOString() });
  return json({
    madeAt: new Date().toISOString(),
    account,
    yourData: mine,
    ...(Object.keys(aboutMe).length ? { aboutYourPage: aboutMe } : {}),
    daysYouOpenedTheApp: (days ?? []).map((d) => d.day),
    sharedWith: SHARED_WITH,
    questions: 'privacy@pahun.in',
  });
}

export async function myPrivacyRequests(me: Caller) {
  const { data, error } = await db.from('privacy_requests')
    .select('id, created_at, kind, note, status, due_at, answer, handled_at, nominee_name')
    .eq('user_id', me.id).order('created_at', { ascending: false }).limit(50);
  if (error) throw error;
  return json({ requests: data ?? [] });
}

export async function newPrivacyRequest(me: Caller, body: Record<string, unknown>) {
  const kind = String(body.kind);
  if (!(KINDS as readonly string[]).includes(kind)) return fail('Pick what you want us to do');
  const note = text(body.note, 1000);
  const nomineeName = text(body.nomineeName, 80);
  const nomineeContact = text(body.nomineeContact, 120);
  if (kind === 'nominate' && (!nomineeName || !nomineeContact)) return fail('Add the name and phone or email of the person you choose');
  if ((kind === 'correct' || kind === 'complain') && !note) return fail('Tell us what to correct or what went wrong');
  if (!(await takeDailySlot(db, me.id, 'privacy', LIMITS.privacyRequestsPerUser))) return fail('You have sent several requests today. We will answer those first.', 429);
  const { data, error } = await db.from('privacy_requests').insert({
    user_id: me.id, kind, note,
    nominee_name: kind === 'nominate' ? nomineeName : null,
    nominee_contact: kind === 'nominate' ? nomineeContact : null,
  }).select('id, due_at').single();
  if (error) throw error;
  return json({ ok: true, id: data.id, dueAt: data.due_at });
}
