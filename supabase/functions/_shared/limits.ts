// Daily limits for anything that costs money or can be abused (SMS codes, uploads, requests,
// applications). One place, so every function counts the same way, and a database error
// refuses instead of letting requests through.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';

/** Takes one of `who`'s `perDay` slots for `kind` (under a lock). `projectMax` = whole-project daily ceiling. */
export async function takeDailySlot(db: SupabaseClient, who: string, kind: string, perDay: number, projectMax?: number): Promise<boolean> {
  const { data, error } = await db.rpc('take_daily_slot', { p_who: who, p_kind: kind, p_limit: perDay, p_project_max: projectMax ?? null });
  if (error) {
    console.error(`${kind}: take_daily_slot failed`, error.code);
    return false;
  }
  return data === true;
}

/** The limits, written once. */
export const LIMITS = {
  smsPerPhone: 5, smsProject: 20000,            // sign-in codes
  applyPerIp: 10, applyPerPhone: 3, applyProject: 5000,
  contactPerIp: 10,
  feedbackPerUser: 5,                            // in-app feedback, signed in (also 1 a minute)
  errorsPerIp: 60,
  uploadsPerArtisan: 20,
  asksPerPatron: 20,
  classRequestsPerArtisan: 5,
  meetsPerPatron: 3,
  invitesPerPatron: 5,
  referralsPerMonth: 5,                         // artisans a patron can invite in 30 days
  thanksPerArtisan: 50,                         // thank-you notes an artisan can send a day
  supportWritesPerDay: 3,                       // words of support a patron can write or edit a day
  shareLinksPerPatron: 200,                     // new or reused share links asked for
  linkVisitsPerVisitor: 300,                    // share-link visits one browser can make a day
  checkoutsPerPatron: 30,
  notifyFollowersHours: 12,
  campaignSendsPerDay: 3,
  stallLinksPerStaff: 300,                      // QR stickers one staff member can link a day at a mela
  stallClaimsPerArtisan: 10,                    // tries an artisan gets to link their own sticker a day
  reportsPerUser: 20,                           // reports one person can send a day
  blocksPerUser: 50,                            // people one person can block a day
  exportsPerUser: 3,                            // "Download my data" a day
  privacyRequestsPerUser: 5,                    // privacy requests (correct, erase, nominate...) a day
} as const;
