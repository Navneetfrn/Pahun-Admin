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
| Artisan uploads | Supabase Edge Function `submit` | The app posts uploads here; max 10 photos, 20 uploads per artisan a day |
| Deploy | `.github/workflows/admin.yml` | On every push to `main`: applies the database setup, deploys both functions, publishes the admin |

The app reads the catalogue from `<supabase>/storage/v1/object/public/content/crafts/`. The
first time a staff member signs in, the 47 bundled crafts are copied into Supabase.

## Try it without Supabase

Open `admin/index.html` from any web host: when `admin/config.js` is empty it runs in **demo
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
9. **The app (Pahun-App repo).** Set these for the web build (Netlify) and in EAS for the store builds:
   `EXPO_PUBLIC_SUPABASE_URL` = `https://<ref>.supabase.co` and
   `EXPO_PUBLIC_SUPABASE_ANON_KEY` = the publishable key from Supabase → Project Settings → API
   Keys. Both are safe to be public.

## Costs

- Supabase Free covers this to start (2 free projects per account). Pro is about US$25/month.
- Claude: roughly 10–40 cents per craft researched and 1–2 cents per upload cleaned.
- GitHub Pages: free on a public repo.

## Limits today

- Artisans and followers aren't sent push notifications from the admin yet; that needs the
  Pahun API (`server/` in Pahun-App). Send a note by phone or WhatsApp for now.
- An artisan is identified by their display name until artisans sign in through Supabase.
- Published artisan pieces are written to `content/works/index.json`; the app doesn't show
  that feed yet.
