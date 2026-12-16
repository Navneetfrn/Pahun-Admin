# Working on Pahun on your own computer

Three repos, each with one job:

| Repo | What | Runs where |
| --- | --- | --- |
| Pahun-App | The phone app and pahun.in/app (Expo) | Phones, browser |
| Pahun-Admin | Admin panel and the whole backend (`supabase/`) | admin.pahun.in, Supabase |
| Pahun-Website | pahun.in pages | GitHub Pages |

## Database and server functions

You need Docker and Deno 2.

```sh
docker compose up -d          # a blank Postgres 17 on port 54329
scripts/db-check.sh           # stand-in for Supabase, every migration twice, security test
docker compose down -v        # throw it away
```

Server functions:

```sh
cd supabase/functions
deno check */index.ts _shared/*.ts
deno test _shared/
```

The same checks run on every pull request (`.github/workflows/admin.yml`). For the
1-million-user test see `docs/load-test.md`.

## The app

```sh
cd ../Pahun-App
npm ci
npm run web                   # demo data, nothing leaves the computer
npm run lint && npm test && npm run check:i18n
```

Without `EXPO_PUBLIC_SUPABASE_URL` the app runs in demo mode on sample data, so you can work on
screens without any keys.

## Database types

After a migration is published, `scripts/gen-types.sh ../Pahun-App` writes the table and
function types into the app (`src/types/database.ts`).

## Talking to the api function

- Paths work with or without `/v1` (`/functions/v1/api/v1/orders` = `/functions/v1/api/orders`).
  A future breaking change goes under `/v2` while `/v1` keeps working.
- Every call should send `X-Request-Id` (any 8 to 64 letters, digits or dashes) and
  `X-App-Version` (for example `1.0.0`). The server answers with the same `X-Request-Id` and
  writes it next to any error in the logs, so a problem a person reports can be found.
- Changes that create something (orders, asks, invites, reports and so on) can send
  `X-Idempotency-Key`. Sending the same key again returns the first answer instead of doing it
  twice.
- `GET /config` (no sign-in) returns the feature switches and the oldest app version allowed.
  An older app gets `426` and is asked to update; a switched-off feature gets `503`.
- Staff change both in the `settings` table: `features` and `min_app_version`.
