-- Architecture foundations (progress board 167, 168, 159, 171, 175).
-- Safe to run twice: every step checks before it changes anything.

/* ---------- 167: time-ordered ids (UUID v7) ----------
   New rows get ids that sort by creation time, which keeps indexes compact at millions of rows.
   Existing ids stay as they are; ids are never shown to people as running numbers. */
create or replace function public.uuid_v7() returns uuid
language sql volatile set search_path = '' as $$
  -- 48 bits of Unix milliseconds, then random bits, with the version set to 7.
  select encode(
    set_bit(set_bit(
      overlay(uuid_send(gen_random_uuid()) placing substring(int8send(floor(extract(epoch from clock_timestamp()) * 1000)::bigint) from 3) from 1 for 6),
    52, 1), 53, 1), 'hex')::uuid
$$;

do $$
declare r record;
begin
  for r in
    select c.relname as tbl, a.attname as col
    from pg_attrdef d
    join pg_class c on c.oid = d.adrelid
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    join pg_attribute a on a.attrelid = c.oid and a.attnum = d.adnum
    where pg_get_expr(d.adbin, d.adrelid) = 'gen_random_uuid()' and c.relkind in ('r', 'p')
  loop
    execute format('alter table public.%I alter column %I set default public.uuid_v7()', r.tbl, r.col);
  end loop;
end $$;

/* ---------- 168: created and updated times on every business table ----------
   Logs and caches keep their own single time column ("at", "day") and are left alone.
   stall_codes is left out: the stall_codes_list view selects s.*, so new columns would break it. */
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'admins', 'app_users', 'artisan_accounts', 'artisan_invites', 'artisan_leads', 'artisan_referrals', 'artisans', 'asks',
    'blocks', 'bookings', 'checkouts', 'city_meet_rsvps', 'city_meets', 'class_requests', 'commissions', 'connections',
    'contact_messages', 'crafts', 'follows', 'melas', 'nps', 'orders', 'partners', 'patron_stats', 'profiles', 'push_jobs',
    'push_sends', 'push_templates', 'push_tokens', 'reminders', 'reports', 'requests', 'settings', 'share_links',
    'submissions', 'support_messages', 'thank_notes', 'works']
  loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table public.%I add column if not exists created_at timestamptz not null default now()', t);
    execute format('alter table public.%I add column if not exists updated_at timestamptz not null default now()', t);
    execute format('drop trigger if exists touch_updated_at on public.%I', t);
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

/* ---------- 159 and 175: feature switches and the oldest app version still allowed ----------
   Staff change these in the settings table (admin panel); the api function reads them. */
create or replace function public.settings_rules() returns trigger
language plpgsql as $$
declare v numeric;
begin
  if new.key in ('platform_fee_pct', 'booking_fee', 'agent_commission_pct') then
    v := (new.value #>> '{}')::numeric;
    if new.key = 'platform_fee_pct' and (v < 0 or v > 90) then raise exception 'Platform fee must be 0 to 90%%'; end if;
    if new.key = 'booking_fee' and (v < 0 or v > 5000) then raise exception 'Booking fee must be ₹0 to ₹5,000'; end if;
    if new.key = 'agent_commission_pct' and (v < 0 or v > 50) then raise exception 'Agent commission must be 0 to 50%%'; end if;
  end if;
  if new.key = 'features' and jsonb_typeof(new.value) <> 'object' then raise exception 'Features must be a list of on/off switches'; end if;
  if new.key = 'min_app_version' and (new.value #>> '{}') !~ '^\d+\.\d+\.\d+$' then raise exception 'Version must look like 1.0.0'; end if;
  return new;
end $$;

insert into public.settings (key, value) values
  ('features', '{"checkout": true, "meets": true, "asks": true, "support": true, "thanks": true, "invites": true, "referrals": true, "reports": true, "classes": true, "notify": true}'),
  ('min_app_version', '"1.0.0"')
on conflict (key) do nothing;

/** What every app may read before signing in: the feature switches and the oldest allowed version. */
create or replace function public.app_config() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'api', 1,
    'features', coalesce((select value from public.settings where key = 'features'), '{}'::jsonb),
    'minAppVersion', coalesce((select value #>> '{}' from public.settings where key = 'min_app_version'), '1.0.0'))
$$;
revoke all on function public.app_config() from public;
grant execute on function public.app_config() to anon, authenticated;

/* ---------- 171: a retried tap never does the same thing twice ----------
   The api function stores the answer to each POST that carries an Idempotency-Key and gives the same
   answer to a repeat. Only the server (service role) touches this table. Kept for two days. */
create table if not exists public.idempotency_keys (
  user_id text not null,
  key text not null check (length(key) between 8 and 64),
  route text not null,
  status int not null,
  body jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.idempotency_keys enable row level security;
drop policy if exists "ops staff" on public.idempotency_keys;
create policy "ops staff" on public.idempotency_keys for select to authenticated using ((select public.is_ops()));

do $$
begin
  if exists (select 1 from cron.job where jobname = 'idempotency-trim') then
    perform cron.unschedule('idempotency-trim');
  end if;
end $$;
select cron.schedule('idempotency-trim', '20 21 * * *', $$set statement_timeout = '55s'; delete from public.idempotency_keys where created_at < now() - interval '2 days'$$);  -- 02:50 IST
