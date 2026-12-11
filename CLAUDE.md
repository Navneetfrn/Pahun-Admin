# Pahun admin and backend: notes for Claude

This repo holds the admin panel (admin.pahun.in, static, no build step) and the whole Supabase
backend for Pahun: `supabase/migrations/` and the Edge Functions in `supabase/functions/`.

## Owner's rules
- Show a demo first (a preview or screenshots) before changing anything live.
- "push" = commit and push to GitHub. "publish" = make it live (Actions > Admin panel > Run workflow).
- Never publish without the owner saying "publish".
- Never print secrets, test-login codes or anyone's phone number in chat or logs.
- Never touch the goldook Supabase project; it is a different app.
- Check new work against docs/new-app-checklist.md.

## Rules from the checklist
- Every table has RLS. Policies wrap checks as `(select auth.uid())` / `(select public.is_ops())`
  and avoid "owner OR staff" in one policy (it stops the index being used).
- Guard triggers are `security invoker` and test `current_user = 'authenticated'`.
- Lists ask for 50 rows a page; staff lists cap at 500; exports page 1,000 at a time.
- Counts come from `ops_cache` / `ops_daily_stats`, refreshed by pg_cron, never live over big tables.
- Anything that costs money or sends messages takes a slot from `take_daily_slot` first.
- Big sends go through `push_jobs` (queue, batches, receipts saved before sending).
- Before a pull request: `supabase/tests/supabase-stub.sql` + migrations twice + `rls.sql` on a
  blank Postgres, `deno check`, `deno test supabase/functions/_shared/`. See docs/load-test.md for
  the 1-million-user test.
