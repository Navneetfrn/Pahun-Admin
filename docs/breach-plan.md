# Pahun incident and data breach plan

What to do when something goes wrong: a hacked staff account, a bad update, lost data, or
personal data that may have leaked (DPDP Act 2023 s.8(6), DPDP Rules 2025 Rule 7). Keep a copy
offline.

**Who is in charge:** the owner (Grievance Officer), privacy@pahun.in. Fill in the company's
registered name and address here before launch.

## Quick actions

**A staff account may be compromised** (strange approvals, payouts, settings)
1. Supabase > SQL editor: `delete from public.admins where email = 'that@email';`
2. End their sessions: `delete from auth.sessions where user_id = (select id from auth.users where email = 'that@email');`
3. They change their password and re-enrol their authenticator app; add them back only after.
4. Check `audit_log` (admin > Logs): every staff change, old and new values, can't be edited.

**A person says someone else is in their account**
1. End their sessions: `delete from auth.sessions where user_id = '<their id>';`
2. Check their phone number wasn't changed (Supabase > Authentication > Users).

**Bad update**
- Website: re-upload the previous files to GoDaddy (keep the last release zip), or revert the commit.
- Admin: Pahun-Admin > revert the commit > Actions > Admin panel > Run workflow.
- A server function: redeploy the previous version from git.
- App: halt the rollout (Play Console > Production > Halt rollout; App Store > pause phased release).

**Data deleted or damaged by mistake**
1. Switch off what is causing it. 2. Supabase > Database > Backups > restore the last good daily
backup (Pro plan). Restoring replaces the whole database; note anything added since.

**Payments look wrong**
1. Razorpay dashboard: compare captured payments with admin > Orders.
2. The hourly `jobs` function confirms paid orders the phone missed; the alarm emails if a paid
   order stays unconfirmed. Refund from Razorpay if needed.

## If personal data may have leaked: first hour
1. Stop the leak (switch off the function, rotate the key: Supabase > Project Settings > API keys).
2. Write down what happened, when, which data, how many people (from logs).
3. Tell the Data Protection Board of India and each affected person **without delay**, and send the
   Board the full report **within 72 hours** (what happened, data affected, likely effects,
   what you did, contact person).
4. Tell people in plain words what happened and what they should do.

## Afterwards
A short no-blame note: what happened, why, and the rule added so it can't happen again
(add it to the New app checklist's "Lessons" table).
