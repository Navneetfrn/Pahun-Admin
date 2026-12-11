-- Runs last. Supabase gives the public key (anon) and every logged-in person (authenticated)
-- full rights on new tables by default, and only the row rules stand in the way. Here the
-- rights themselves are cut back too, so a forgotten rule can't open a table:
--   * the public key reads only artisan pages and live work, nothing else;
--   * logged-in people can only do what the app needs, column by column where it matters;
--   * new tables get no rights until a migration grants them.

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
grant select on public.artisans, public.works to anon;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon;

revoke truncate, trigger, references on all tables in schema public from authenticated;

-- People's own rows: only these columns can change.
revoke insert, update, delete on public.profiles, public.follows, public.connections, public.asks, public.checkouts,
  public.usage_slots, public.push_jobs, public.ops_cache, public.ops_daily_stats, public.alert_state from authenticated;
grant update (name, city, state, lang, push_updates, push_followed, push_orders) on public.profiles to authenticated;
grant insert, delete on public.follows, public.connections to authenticated;
-- Staff-only tables keep their rights for staff; the row rules check the 2-step code.
grant select on public.ops_cache, public.ops_daily_stats, public.alert_state, public.push_jobs, public.usage_slots to authenticated;

-- Functions: only the ones the app and admin call are open to logged-in people.
revoke execute on all functions in schema public from anon;
grant execute on function public.is_admin(), public.is_ops() to anon;
