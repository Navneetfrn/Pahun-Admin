# Pahun admin panel

The Pahun app itself lives in the private Pahun-App repo. This repo is only the admin panel
and its Supabase setup, so it can be public for GitHub Pages.

A browser tool for the Pahun team at **https://admin.pahun.in**. No coding needed.

- **Craft catalogue**: add or edit any GI craft: name, state, region, category, GI number,
  photos, summary, story, how it's made, materials and sources. A live phone preview shows the
  craft page as patrons will see it. **Publish to app** puts it in Explore within a few
  minutes, with no app update.
- **Review queue**: everything artisans upload from the app's Upload tab lands here first. The
  team sees the artisan's original next to an editable copy, tidies the title, story, price and
  photos, then **Publish**, **Ask for a change** or **Don't publish**.
- **AI helpers**
  - *Research and draft* (Claude Opus 5.5 with web search): type a craft's name and it reads the
    GI Registry and trusted sources, writes the entry in our own words, lists the sources it
    used and suggests the GI application number.
  - *Clean up with AI* (review queue): translates an upload from any of the 16 artisan
    languages, fixes spelling and capitals, keeps the artisan's voice, removes phone numbers and
    links, and lists problems to check (missing size, odd price, photo that doesn't match).
  - *Photo clean-up* (runs in the browser, no key): remove background (AI cut-out model),
    brighten and balance, place on the Pahun background with a soft shadow, crop, rotate.

**Guard rails.** A GI number only shows in the app after a person ticks "I opened application N
on the GI Registry and it matches". AI text is always a suggestion with its sources; someone
has to press Use and then Publish. Artisans' originals are kept unchanged.

## How it fits together

| Piece | Where | What it does |
| --- | --- | --- |
| Admin pages | `admin/` → GitHub Pages (admin.pahun.in) | Static site, no build step |
| First catalogue | `content/crafts/` | The 47 crafts copied into Supabase on the first sign-in |
| Database and staff sign-in | Supabase (`supabase/migrations/`) | Tables `admins`, `crafts`, `submissions`; only people listed in `admins` can read or write |
| Photos and the published catalogue | Supabase Storage | `content` bucket (public, read by the app), `uploads` bucket (private, artisans' originals) |
| AI | Supabase Edge Function `ai` | Calls Claude; only staff can use it; the key never reaches the browser |
| Artisan uploads | Supabase Edge Function `submit` | Signed-in artisans only; up to 6 photos of 5 MB (checked by file contents), 20 uploads a day |
| Partner applications | Edge Function `apply` | Artisans, delivery partners, agents, advertisers, shops and collectives apply from the app or website; 3 a day per phone |
| Contact form, NPS, app errors | Edge Function `collect` | Open intake with limits; emails and phone numbers are removed from error reports |
| Push campaigns | Edge Function `push` | Staff with the 2-step code only; a real send needs a test of that template in the last 24 h, at most 3 a day; sends are queued |
| The app's server | Edge Function `api` | Artisans, follow, connections, requests, orders, payments, delivery, delete account (replaces the old Node `server/`) |
| Payments and delivery | `razorpay-webhook`, `shiprocket-webhook`, `jobs` | Razorpay held transfers, auto-release, nightly reconcile; Shiprocket tracking |
| Queues and watch | `push-worker`, `health-watch` | Sends queued pushes in batches; emails the owner once per problem |
| Sign-in texts | `sms-hook` | Supabase Send SMS hook through MSG91, 5 texts per phone a day |
| Checks | `.github/workflows/admin.yml` | Every push and pull request: database set up twice on a blank Postgres, 59 security checks, function type checks and tests |
| Deploy | `.github/workflows/admin.yml` | Only from Actions → Admin panel → **Run workflow**: applies the database setup, deploys the functions, publishes the admin |

The app reads the catalogue from `<supabase>/storage/v1/object/public/content/crafts/`. The
first time a staff member signs in, the 47 bundled crafts are copied into Supabase.

## Operations page (admin.pahun.in/ops)

Built from the admin feature template. Staff sign in with their password **and a 6-digit
authenticator code** (Supabase MFA); the database refuses every read and change without both.

| Module | What staff can do |
| --- | --- |
| Dashboard | Total users (+ today), active today and returning, active in 7 days, orders, custom requests, patrons by amount spent; growth charts for 7 / 30 / 90 days or a year, with a daily table |
| Metrics & numbers | 15 KPIs (CAC, CPI, activation, DAU, DAU/MAU, D1/D7/D30 retention, churn, paid conversion, ARPU, MRR, LTV, LTV/CAC, payback, NPS, referral coefficient); monthly numbers form and 12-month table; NPS answers |
| Users | Paged list with search, sort, activity filter (active, slowing, inactive, getting started, need a nudge), spend filter, call / WhatsApp / email, Excel export |
| Partners & approvals | Every partner type in one list with filters and tiles; each application has type-specific details, papers, payout account, a "before approving" checklist, ask for more, reject, suspend, re-approve, staff note and history; duplicate-phone warning |
| Agents | Referral code issued on approval; referred people, paying customers, earned / to pay / paid; commission rate; mark commission paid (only to an approved agent with a checked payout account) |
| Orders | New → Packed → Shipped → Delivered → Paid out, or Cancelled; assign a delivery partner; mark paid; pay out the artisan with a reference (database blocks it unless the artisan and their payout account are checked); Pahun fee setting |
| Bookings | Workshops and studio visits: find an artisan or an outside host, mark paid, done, cancel; booking fee |
| Custom requests, Inbox | Made-to-order leads with status; website messages with reply by email, close and reopen |
| Push campaigns | Templates with a phone preview and character limits, audiences with live sizes, test to me, send (confirm first), switch off, sent history |
| Logs | App errors (last 24 h count) and every staff change, old → new, written by the database and not editable |
| QR stickers | Make a batch of numbered QR stickers (print-ready PDF, 4 per A4 page); at a mela stall, scan one on a phone, fill in the artisan's name, mobile, craft, stall and photo, and their account, page and partner application are made and the sticker linked in one step. Works with no signal (saved on the phone, sent when the signal returns). Unlink, move to another stall, print again; scans counted per sticker |
| Reminders, Settings | Owner to-dos due on a date or at a number of users; dark theme; desktop alerts for new activity |

Everywhere: refreshes every minute, alerts for new applications / messages / requests / sign-ups,
Excel download for each list, sections that fold away, and a part that fails to load doesn't
stop the rest. The page refuses to run inside another site, only connects to Supabase, isn't
indexed and sends no referrer.

**Who fills the tables.** Sign-ups fill `profiles` and `app_users` through database triggers;
the `api` function writes orders, follows, requests and push tokens. Dashboard numbers come
from ready-made tables (`ops_cache`, `ops_daily_stats`) refreshed by scheduled jobs, so the
page stays fast at millions of users.

**Not switched on yet:** emails to partners (needs an email service such as Resend), Google
sign-in (needs a Google Cloud client in Supabase), and staff roles (everyone can do everything).

## Try it without Supabase

Open `admin/index.html` (or `admin/ops/`) from any web host: when `admin/config.js` is empty it runs in **demo
mode** with the real 47-craft catalogue and four sample uploads, kept in that browser only. AI
answers are samples.

## Setup (once, about 20 minutes)

1. **Supabase project.** In [supabase.com/dashboard](https://supabase.com/dashboard) → New
   project: name `pahun`, region **Mumbai (ap-south-1)**, save the database password somewhere
   safe. When it's ready, copy the **Project ref** from Project Settings → General (20 lowercase letters, also the first part of `https://<ref>.supabase.co`).
2. **Access token.** [supabase.com/dashboard/account/tokens](https://supabase.com/dashboard/account/tokens)
   → Generate new token → copy it.
3. **GitHub secrets.** In **Pahun-Admin** → Settings → Secrets and variables → Actions → New repository secret:
   - `SUPABASE_ACCESS_TOKEN`: the token from step 2
   - `SUPABASE_PROJECT_REF`: the ref from step 1
   - `ANTHROPIC_API_KEY` (optional, turns the AI helpers on): from
     [console.anthropic.com](https://console.anthropic.com) → API keys
   - Optional, each switches one part on: `RESEND_API_KEY`, `OWNER_EMAIL`, `ALERT_FROM_EMAIL`
     (alarm emails), `TURNSTILE_SECRET` (website forms), `MSG91_AUTH_KEY`, `MSG91_TEMPLATE_ID`,
     `SEND_SMS_HOOK_SECRET` (sign-in texts), `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
     `RAZORPAY_WEBHOOK_SECRET` (payments), `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD`,
     `SHIPROCKET_WEBHOOK_TOKEN` (delivery), `EXPO_ACCESS_TOKEN` (push). The workflow copies them into Supabase.
4. **Make Pahun-Admin public** (Settings → General → Change visibility). It holds no keys:
   they live in GitHub secrets and Supabase. Pahun-App stays private.
5. **GitHub Pages.** Pahun-Admin → Settings → Pages → Source: **GitHub Actions**. Custom domain:
   `admin.pahun.in`, then tick **Enforce HTTPS** once it's offered. (Pages on a private repo
   needs GitHub Pro; on a public repo it's free.)
6. **Run it.** Pahun-Admin → Actions → **Admin panel** → Run workflow. Green ticks mean the database,
   functions and pages are live.
7. **Squarespace DNS.** Domains → pahun.in → DNS → Custom records → add
   **CNAME**, Host `admin`, Data `navneetfrn.github.io`. It can take up to an hour.
8. **Staff accounts.** Supabase → Authentication → Users → Add user (email + password, tick
   Auto confirm). Then Table editor → `admins` → Insert row with the same email and a name. Or
   in SQL editor: `insert into admins (email, name) values ('someone@pahun.in', 'Asha');`
   The first time someone opens admin.pahun.in/ops they scan a QR code with Google
   Authenticator, Microsoft Authenticator or Authy; after that they type the 6-digit code.
9. **The app (Pahun-App repo).** Set these for the web build (Netlify) and in EAS for the store builds:
   `EXPO_PUBLIC_SUPABASE_URL` = `https://<ref>.supabase.co` and
   `EXPO_PUBLIC_SUPABASE_ANON_KEY` = the publishable key from Supabase → Project Settings → API
   Keys. Both are safe to be public.

## Costs

- Supabase Free covers this to start (2 free projects per account). Pro is about US$25/month.
- Claude: roughly 10–40 cents per craft researched and 1–2 cents per upload cleaned.
- GitHub Pages: free on a public repo.

## Readiness for millions of users

- [docs/new-app-checklist.md](docs/new-app-checklist.md): every checklist item with ✅ / 🟡 / ❌.
- [docs/load-test.md](docs/load-test.md): the 1-million-user test and how to repeat it.
- [docs/running-costs.md](docs/running-costs.md) and [docs/breach-plan.md](docs/breach-plan.md).

## Limits today

- Published artisan pieces go into the `works` table; the app still shows the bundled
  catalogue until its Explore tab reads `works` (next stage).
