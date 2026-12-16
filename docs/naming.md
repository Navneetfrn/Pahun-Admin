# Names and folders

One way of naming things across the three repos, so anyone can find their way.

## Database (`supabase/migrations/`)
- Tables: plural, lower case with underscores (`city_meets`, `push_jobs`).
- Columns: lower case with underscores; ids are `id`, links are `<thing>_id` (`artisan_id`).
- Times: `created_at` and `updated_at` on business tables (kept up to date by the
  `touch_updated_at` trigger); logs and counters use one `at` or `day` column.
- New ids: `public.uuid_v7()` (time-ordered).
- Functions: verbs (`take_daily_slot`, `share_link_click`); guard triggers end in `_guard`.
- Migration files: `YYYYMMDDHHMMSS_what.sql`, safe to run twice.

## Server functions (`supabase/functions/`)
- One folder per function, entry `index.ts`; shared code in `_shared/`, one topic per file,
  tests beside it as `<topic>.test.ts`.
- API routes: lower case nouns with dashes (`/share-links`, `/artisan/notify-followers`).

## App (Pahun-App `src/`)
- `app/`: screens, named by their address (expo-router). Patron screens in `(patron)`, artisan
  screens in `(artisan)`.
- `components/`: PascalCase files (`MelaCard.tsx`).
- `services/`: one file per server area (`payments.ts`, `meets.ts`); all calls go through
  `services/api.ts`.
- `lib/`: small helpers with no screen (`format.ts`), tests beside them.
- `store/`: app state (zustand). `theme/`: colours and sizes, the only place they come from.
- `i18n/langs.json`: artisan-side text, keys short and grouped by a prefix (`sl_`, `upd_`).
