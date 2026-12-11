# New app checklist: Pahun

Pahun's copy of the New app checklist, checked on 11 Dec 2026 against the code in Pahun-App,
Pahun-Admin and Pahun-Website. ✅ done and tested · 🟡 built, needs a setting or a live test ·
❌ not done yet (with the reason). Each ❌ and 🟡 is a task.

## Day 0 answers

| Question | Answer |
| --- | --- |
| Growth target | Year 1: 100,000 people (2,000 artisans). Year 3: 1,000,000. Busiest minute: a festival sale (Diwali week) or a viral artisan share, ~50× a normal minute. |
| Must never break | 1. Payments and payouts (held money). 2. Sign-in. 3. An artisan's page and work. |
| Busy tables | profiles, app_users, app_activity, follows, push_tokens, push_log, usage_slots, orders. Each has indexes and paging from v1. |
| Building blocks | Supabase (Mumbai), Expo + React Native (one code base for Android, iPhone, web), GitHub, GoDaddy (website), GitHub Pages (admin). Cloudflare recommended in front of pahun.in (see Security). |
| Monthly cost | docs/running-costs.md: ~₹2,500 at 1k, ~₹11,000 at 50k, ~₹3.5 lakh at 1M. |
| Separate addresses | App: pahun.in/app and the stores. Admin: admin.pahun.in (own repo). Partner portal: not yet (partners apply on pahun.in/partners.html and are managed in the admin). |
| Languages | Patron side English; artisan side 16 languages through `useT()` (draft translations, need native review). |
| Store and legal | Privacy, terms, refunds, delete-account pages added (drafts for the owner to confirm); in-app deletion; reviewer test number. |

### Data list

| Record | Owner | Who else sees it | Kept |
| --- | --- | --- | --- |
| Profile (name, phone, city, language) | the person | staff (admin user list) | while the account exists; 30 days after deletion |
| Artisan page and work | artisan | everyone once approved | while the account exists |
| Payout account, pickup address | artisan | staff, server | while approved |
| Partner applications and papers | applicant | staff | 2 years if not approved |
| Follows, My Network, requests | the person | the artisan sees requests to them | while the account exists |
| Orders and payments | patron and artisan | staff; courier sees address | 8 years (tax law), name/phone removed on deletion |
| Push tokens | the person | server | until the phone says it's gone, or deletion |
| App errors | — | staff | 90 days |
| Daily-limit counters | — | staff | 2 days |
| Staff action log | — | staff (read-only) | kept |

## The 10 rules that matter most

| Rule | Status |
| --- | --- |
| Every screen asks for one page (50 rows) | ✅ app `api` lists, admin users list. 🟡 admin partners/orders/inbox load open rows + newest 500 (bounded, not yet paged) |
| Counts and charts worked out in the background | ✅ `ops_cache`, `ops_daily_stats`, timed jobs |
| Anything touching many people goes through a queue | ✅ `push_jobs` + `push-worker` (campaigns, follower updates) |
| Every background job under a minute | ✅ all under 14 s at 1M locally (see load-test.md) |
| Every search/sort has an index, tested at 1M rows | ✅ 40 of 40 measures pass |
| Every row locked to its owner by row rules | ✅ 59-check security test with several logins, run on every push |
| Daily limit on everything costly | ✅ SMS, applications, contact, errors, uploads, requests, checkouts, AI, campaigns |
| Admin on its own address with two-step sign-in | ✅ admin.pahun.in; catalogue now needs the 2-step code too |
| Alarm emails the owner once per problem | 🟡 `health-watch` built; needs RESEND_API_KEY and OWNER_EMAIL secrets |
| 1 million pretend users test before launch | ✅ locally. 🟡 repeat on the real Supabase server |

## Security

### Sign-in and accounts
- ✅ Phone code sign-in with daily caps per number (5) and per project (20,000) in the `sms-hook`.
- 🟡 CAPTCHA: Turnstile on every website form (needs the site key + TURNSTILE_SECRET). ❌ Not in front of the app's code request yet (needs a web view in the app); the per-number cap stands in.
- 🟡 Leaked-password protection and session length: switch on in Supabase > Authentication (staff passwords); set sessions to 90 days. ❌ No app-lock PIN yet.
- ✅ Delete account: asks for a sign-in in the last 10 minutes, removes data and files, keeps orders anonymised for 8 years. (No Apple/Google sign-in, so no tokens to revoke.)
- 🟡 Reviewer account: add a Supabase "test phone number" with a fixed code (no SMS, not logged).

### Data access
- ✅ Row-level security on every table (the test fails if any table lacks it).
- ✅ Public key reads only artisan pages and live work; rights cut back table by table.
- ✅ Staff checks on the server: `is_ops()` = confirmed staff email + 2-step code. Fixed: an unconfirmed sign-up using a staff email used to count as staff.
- ✅ Every staff change written to `audit_log` by the database (can't be edited or deleted).
- ✅ Row and size caps: 500 pieces per artisan, 5,000 follows, 2,000 connections, 5 phones, 6 photos of 5 MB, 4 papers of 5 MB.

### Secrets and keys
- ✅ No secrets in code; app and website hold only public keys. Function secrets live in Supabase.
- ✅ Timed jobs use a random token kept in Vault, not the service key.
- 🟡 Signing keys: EAS keeps them; owner should download an offline copy.
- ✅ GitHub Actions pinned to commit codes (Pahun-Admin). ❌ Pahun-App has no workflows yet.

### Uploads, payments and messages
- ✅ Files checked by their first bytes (JPEG/PNG/WebP/PDF), private `uploads` bucket. Fixed: uploads used to accept anyone's name with no sign-in.
- ✅ Payments: prices from the database, Checkout signature + Razorpay capture check, webhook, hourly auto-release and a daily payment check; a retried tap never charges twice (idempotency key).
- ✅ Daily caps (see costs doc). ✅ Campaigns need a "send test to me" in the last 24 h before a real send.

### Separation
- ✅ Admin on its own address and repo. ❌ No separate partner portal (not needed yet).
- 🟡 Website headers (HSTS, CSP, frame blocking) in `.htaccess` for GoDaddy; check they apply after upload. Recommended: put pahun.in behind Cloudflare (free) for DNSSEC, bot protection and headers.
- ❌ SPF, DKIM, DMARC for pahun.in email: set when the mailbox and Resend are set up.
- 🟡 Security scan: `npm audit` shows 7 moderate issues in Expo's build tools (not in the shipped app); semgrep not set up yet.

**⚠️ Pahun-App and Pahun-Admin are public repositories.** No secrets are in them, but the
earlier README said Pahun-App should be private. Make it private unless it's public on purpose.

## Architecture and database at scale
- ✅ Paging 50 at a time, "load more" by date cursor.
- ✅ Index for every sort; trigram index for search.
- ✅ Totals capped at "10,000+".
- ✅ Owner reads by an indexed owner column (0.1 ms at 1M).
- ✅ Admin numbers from small ready tables; today's every 15 min, history at night.
- ✅ Each admin part loads on its own (existing ops page design).
- ✅ Jobs sliced and under a minute; no job loops over all users in one go (campaign batches look at 5,000 accounts at a time).
- ✅ Each job scheduled once by name (test checks it).
- ✅ Outside calls have time limits (Razorpay 20 s, Shiprocket 20 s, push 15 s, alarms 15 s) and retry next round.
- 🟡 Disk 3× data (15 GB at 1M) and alarm at 70% (needs SUPABASE_MGMT_TOKEN secret for the disk check).
- ✅ Growth steps written as owner reminders: Small server at 40,000 users, Large before 200,000.
- 🟡 Paid plan with daily backups, and one restore drill: to do on the new project.
- ✅ Shared server code in `supabase/functions/_shared`.

## Messages and notifications
- ✅ Queue table; the admin button only adds a job.
- ✅ Worker sends 500 a batch, saves its place first, runs only while there is work.
- ✅ Safe to retry; ✅ audience counted every 3 hours; ✅ 3 sends a day, one per person per 3 days.
- ✅ Channels people switch off one by one: artisans they follow, orders and requests, tips and news.
- ✅ Test send before real send; ✅ dead phone tokens removed.
- 🟡 Email through one sender (Resend) with SPF/DKIM/DMARC: needs the domain set up.

## Monitoring, alarms and backups
- 🟡 `health-watch` every 15 min: site/app/admin down, jobs failing, stale numbers, 10+ errors an hour, paid-but-unconfirmed orders, stuck queue, connections/long queries/disk 70%, owner reminders. Emailed once, then quiet 6 hours. Needs the email secrets.
- 🟡 Outside uptime monitor: point UptimeRobot (free) at `https://<ref>.supabase.co/functions/v1/health-watch`.
- ✅ App error reports to admin > Logs. ❌ Crashlytics/Sentry for native crashes not added yet.
- ❌ Logs copied to a private archive hourly (Goldook's `log-archive`): not yet.
- 🟡 Daily backups + restore drill: on the new Pro project.
- ✅ Incident plan: docs/breach-plan.md.
- ✅ Old data pruned weekly.

## Phone app
- 🟡 Offline: lists kept on the phone, follows/connections queued offline; sign-in kept in the keychain. Other screens still show sample content until the live catalogue is wired (Stage 2).
- ❌ Live updates (EAS Update) not configured yet.
- 🟡 Push set up through Expo for both stores (needs `eas init`, APNs key, Firebase). ❌ iPhone picture extension.
- 🟡 Error reports on; ❌ Crashlytics. ❌ App-lock PIN.
- 🟡 Android code shrinking: set in EAS build properties and test on a phone.
- ❌ Builds by GitHub Actions (EAS cloud builds are used instead; acceptable).
- ✅ iPhone scene start-up and SDK handled by Expo SDK 58.
- 🟡 Screens at 400 px and largest text: design system supports 1.6× text; not re-tested here.
- ✅ One design system (src/theme).

## Releases, code quality and tests
- ✅ Owner rules in CLAUDE.md (app) and README (admin): demo first, push vs publish.
- ✅ Checks on every push (admin repo): migrations twice on a blank database, 59 security checks, function type-check and tests, admin pages parse. Live deploy only by "Run workflow" (publish).
- ✅ Tests for money and limits code first (signatures, file checks, alarm de-duplication).
- ✅ One way to publish each part (workflow / README steps).
- ✅ Database changes in numbered files, applied in order.
- ✅ Dead code removed: the old in-memory `server/`.
- ✅ Shared helpers (src/lib/money).
- 🟡 Translations: new artisan-side texts: none added in this change.
- ✅ Roll back: previous commit + Run workflow; website keeps the previous upload.

## Privacy, legal and store
- 🟡 Privacy policy, terms, refunds, delete-account pages: drafts; the owner must confirm (and fill in the company name, address and Grievance Officer).
- ✅ Deletion in the app and from a web page.
- 🟡 Store data forms: list phone number, name, address, purchases, push token, crash data.
- 🟡 Reviewer test number with a fixed code.
- 🟡 DPDP: consent tick boxes on forms, breach steps in the plan; confirm with a lawyer.
- ✅ Orders kept 8 years, anonymised on deletion.

## Load testing
✅ Done locally (docs/load-test.md). 🟡 Repeat on the Supabase project before launch, plus a
traffic test (requests per second) with pretend accounts.

## Lessons from Pahun (newest first)

| Date | What broke | Cause | Rule it taught |
| --- | --- | --- | --- |
| 11 Dec 2026 | Own profile/follows read the whole table at 1M | Row rule "owner or staff" stops index use | Owner-only rules; staff read through functions |
| 11 Dec 2026 | Follower count never went up when a patron followed | Guard trigger checked the login's role, not who was writing | Guards check `current_user` and run as the caller |
| 11 Dec 2026 | Nightly KPIs timed out at 1M | Unindexed lookup in a KPI | Measure every job at 1M before launch |
| 11 Dec 2026 | Anyone could upload as any artisan | Upload function had no sign-in | Every function decides who the caller is from their login |
| 11 Dec 2026 | Unconfirmed sign-up with a staff email counted as staff | Staff check trusted the email in the token | Staff = confirmed email + 2-step code |
