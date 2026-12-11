-- Pahun core on Supabase: the app's own data, locked to its owner by row-level rules.
-- Replaces the in-memory Node server in Pahun-App/server. The app signs in with Supabase Auth
-- (phone code), reads public catalogue rows directly, and does anything with money, messages
-- or other people through the Edge Function `api` (supabase/functions/api).
-- Safe to run again: the deploy workflow applies every migration on each run.
--
-- Busy tables (millions of rows at 1M users): profiles, app_users, app_activity, follows,
-- push_tokens, push_log, usage_slots, orders. Each has an index for every way it is read.

create extension if not exists pg_trgm with schema extensions;

/* ---------- staff check: only a confirmed email on the staff list ---------- */
-- Before: any login whose token carried a staff email counted. Now the email must belong to a
-- confirmed Supabase account, so an unconfirmed sign-up with a staff address gets nothing.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.admins a join auth.users u on lower(u.email) = lower(a.email)
    where u.id = auth.uid() and u.email_confirmed_at is not null
  );
$$;

/* ---------- people ---------- */
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null default 'patron' check (role in ('patron', 'artisan')),
  name text not null default '' check (char_length(name) <= 80),
  phone text,
  email text,
  city text check (char_length(city) <= 80),
  state text check (char_length(state) <= 60),
  lang text not null default 'en' check (lang ~ '^[a-z]{2,3}$'),
  referred_by text check (char_length(referred_by) <= 20),
  -- Notification channels people can switch off one by one.
  push_updates boolean not null default true,    -- tips and Pahun news (campaigns)
  push_followed boolean not null default true,   -- new work from artisans they follow
  push_orders boolean not null default true,     -- their orders and requests
  created_at timestamptz not null default now(),
  last_active_on date
);

-- New sign-ups get a profile straight away; the role they picked rides in the sign-up metadata.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, role, name, phone, email, referred_by)
  values (new.id,
          case when new.raw_user_meta_data ->> 'role' = 'artisan' then 'artisan' else 'patron' end,
          left(coalesce(new.raw_user_meta_data ->> 'name', ''), 80),
          new.phone, new.email,
          nullif(upper(left(regexp_replace(coalesce(new.raw_user_meta_data ->> 'ref', ''), '[^A-Za-z0-9]', '', 'g'), 20)), ''))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- People may change their name, city, language and notification switches, never their role or referrer.
create or replace function public.profiles_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  -- current_user, not the login's role: the database's own counters (security definer) may change these.
  if current_user = 'authenticated' and not public.is_ops() then
    new.id := old.id; new.role := old.role; new.phone := old.phone; new.email := old.email;
    new.referred_by := old.referred_by; new.created_at := old.created_at; new.last_active_on := old.last_active_on;
  end if;
  return new;
end $$;
drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before update on public.profiles for each row execute function public.profiles_guard();

-- The admin's app_users list mirrors profiles (id = the person's uuid as text), so the ops
-- pages keep working and the admin never reads the private profiles table directly.
alter table public.app_users add column if not exists push_updates boolean not null default true;
alter table public.app_users add column if not exists search text generated always as (
  lower(coalesce(name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(city, ''))) stored;
create or replace function public.profiles_mirror() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    delete from app_users where id = old.id::text;
    return null;
  end if;
  insert into app_users (id, role, name, phone, email, city, state, joined_at, referred_by, push_updates)
  values (new.id::text, new.role, nullif(new.name, ''), new.phone, new.email, new.city, new.state, new.created_at, new.referred_by, new.push_updates)
  on conflict (id) do update set role = excluded.role, name = excluded.name, phone = excluded.phone,
    email = excluded.email, city = excluded.city, state = excluded.state, push_updates = excluded.push_updates;
  return null;
end $$;
drop trigger if exists profiles_mirror on public.profiles;
create trigger profiles_mirror after insert or update of role, name, phone, email, city, state, push_updates or delete on public.profiles
  for each row execute function public.profiles_mirror();

-- Indexes for every sort and search on the admin Users page (tested at 1 million rows).
create index if not exists app_users_search_trgm on public.app_users using gin (search extensions.gin_trgm_ops);
create index if not exists app_users_spend on public.app_users (spend desc, joined_at desc);
create index if not exists app_users_days on public.app_users (active_days desc, joined_at desc);
create index if not exists app_users_recent on public.app_users (last_active_at desc nulls last, joined_at desc);
create index if not exists app_users_name on public.app_users (name, joined_at desc);
create index if not exists app_users_joined_desc on public.app_users (joined_at desc);
create index if not exists app_users_referred on public.app_users (referred_by) where referred_by is not null;
create index if not exists app_users_role_joined on public.app_users (role, joined_at desc);

-- "I opened the app today": one row a day per person, called by the app at start.
create or replace function public.touch_active() returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then return; end if;
  update profiles set last_active_on = current_date where id = me and last_active_on is distinct from current_date;
  if found then
    insert into app_activity (user_id, day) values (me::text, current_date) on conflict do nothing;
    update app_users set last_active_at = now(), active_days = active_days + 1 where id = me::text;
  end if;
end $$;
revoke all on function public.touch_active() from public, anon;
grant execute on function public.touch_active() to authenticated;

/* ---------- artisans and their work (public catalogue) ---------- */
create table if not exists public.artisans (
  id uuid primary key references public.profiles (id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9-]{2,60}$'),
  name text not null check (char_length(name) between 1 and 80),
  craft text check (char_length(craft) <= 60),
  village text check (char_length(village) <= 80),
  state text check (char_length(state) <= 60),
  bio text check (char_length(bio) <= 2000),
  avatar text check (char_length(avatar) <= 300),
  causes text[] not null default '{}' check (cardinality(causes) <= 10),
  hosts boolean not null default false,
  verified boolean not null default false,
  visible boolean not null default false,   -- staff switch it on when the partner application is approved
  followers integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists artisans_visible_followers on public.artisans (followers desc, id) where visible;
create index if not exists artisans_craft on public.artisans (craft, followers desc) where visible;
create index if not exists artisans_state on public.artisans (state, followers desc) where visible;
create index if not exists artisans_causes on public.artisans using gin (causes) where visible;

-- Money and pickup details: never public, never on the device. Staff and server only.
create table if not exists public.artisan_accounts (
  artisan_id uuid primary key references public.artisans (id) on delete cascade,
  razorpay_account text check (razorpay_account ~ '^acc_[A-Za-z0-9]{6,30}$'),
  pickup_location text check (char_length(pickup_location) <= 80),
  updated_at timestamptz not null default now()
);

create table if not exists public.works (
  id uuid primary key default gen_random_uuid(),
  artisan_id uuid not null references public.artisans (id) on delete cascade,
  submission_id uuid references public.submissions (id) on delete set null,
  title text not null check (char_length(title) between 1 and 200),
  story text check (char_length(story) <= 4000),
  price_inr integer not null check (price_inr between 50 and 2000000),
  photos text[] not null default '{}' check (cardinality(photos) <= 10),
  dims_cm numeric[] not null default '{20,20,10}' check (cardinality(dims_cm) = 3),
  weight_kg numeric not null default 0.5 check (weight_kg > 0 and weight_kg <= 50),
  stock integer not null default 1 check (stock >= 0 and stock <= 1000),
  status text not null default 'live' check (status in ('live', 'hidden')),
  created_at timestamptz not null default now()
);
create index if not exists works_artisan on public.works (artisan_id, created_at desc);
create index if not exists works_live_new on public.works (created_at desc, id) where status = 'live';

-- Row caps so one account can't fill the database.
create or replace function public.works_cap() returns trigger
language plpgsql as $$
begin
  if (select count(*) from works where artisan_id = new.artisan_id) >= 500 then
    raise exception 'An artisan can show up to 500 pieces' using errcode = '54000';
  end if;
  return new;
end $$;
drop trigger if exists works_cap on public.works;
create trigger works_cap before insert on public.works for each row execute function public.works_cap();

alter table public.submissions add column if not exists artisan_uid uuid references public.profiles (id) on delete set null;
create index if not exists submissions_artisan_uid on public.submissions (artisan_uid, created_at desc);

-- Partner applications made from the app are linked to the account; approving an artisan puts
-- their page live, suspending or rejecting takes it down. Done in the database, so the admin
-- can't forget a step.
alter table public.partners add column if not exists user_id uuid references public.profiles (id) on delete set null;
create index if not exists partners_user on public.partners (user_id) where user_id is not null;
create index if not exists partners_status_created on public.partners (status, created_at desc);
create index if not exists partners_type_created on public.partners (type, created_at desc);

create or replace function public.partners_apply_status() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.type = 'artisan' and new.user_id is not null and new.status is distinct from old.status then
    update artisans set visible = (new.status = 'approved'), verified = (new.status = 'approved') where id = new.user_id;
    if new.status = 'approved' then update profiles set role = 'artisan' where id = new.user_id; end if;
  end if;
  return null;
end $$;
drop trigger if exists partners_apply_status on public.partners;
create trigger partners_apply_status after update on public.partners for each row execute function public.partners_apply_status();

/* ---------- following ---------- */
create table if not exists public.follows (
  patron_id uuid not null references public.profiles (id) on delete cascade,
  artisan_id uuid not null references public.artisans (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (patron_id, artisan_id)
);
create index if not exists follows_artisan on public.follows (artisan_id, created_at desc, patron_id);

create or replace function public.follows_count() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if (select count(*) from follows where patron_id = new.patron_id) > 5000 then
      raise exception 'You can follow up to 5,000 artisans' using errcode = '54000';
    end if;
    update artisans set followers = followers + 1 where id = new.artisan_id;
  else
    update artisans set followers = greatest(followers - 1, 0) where id = old.artisan_id;
  end if;
  return null;
end $$;
drop trigger if exists follows_count on public.follows;
create trigger follows_count after insert or delete on public.follows for each row execute function public.follows_count();

/* ---------- My Network and requests ---------- */
create table if not exists public.connections (
  user_id uuid not null references public.profiles (id) on delete cascade,
  other text not null check (char_length(other) between 1 and 80),
  created_at timestamptz not null default now(),
  primary key (user_id, other)
);
create or replace function public.connections_cap() returns trigger
language plpgsql as $$
begin
  if (select count(*) from connections where user_id = new.user_id) >= 2000 then
    raise exception 'Up to 2,000 connections' using errcode = '54000';
  end if;
  return new;
end $$;
drop trigger if exists connections_cap on public.connections;
create trigger connections_cap before insert on public.connections for each row execute function public.connections_cap();

create table if not exists public.asks (
  id uuid primary key default gen_random_uuid(),
  patron_id uuid not null references public.profiles (id) on delete cascade,
  artisan_id uuid not null references public.artisans (id) on delete cascade,
  kind text not null check (kind in ('message', 'call', 'meet', 'visit')),
  text text not null default '' check (char_length(text) <= 1000),
  when_text text check (char_length(when_text) <= 60),
  stay boolean not null default false,
  status text not null default 'new' check (status in ('new', 'accepted', 'declined')),
  note text check (char_length(note) <= 500),
  created_at timestamptz not null default now()
);
create index if not exists asks_patron on public.asks (patron_id, created_at desc);
create index if not exists asks_artisan on public.asks (artisan_id, created_at desc);

/* ---------- orders from the app ---------- */
alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check
  check (status in ('awaiting_payment', 'new', 'packed', 'shipped', 'delivered', 'paid_out', 'cancelled'));
alter table public.orders add column if not exists patron_uid uuid references public.profiles (id) on delete set null;
alter table public.orders add column if not exists artisan_uid uuid references public.artisans (id) on delete set null;
alter table public.orders add column if not exists checkout_id uuid;
alter table public.orders add column if not exists items jsonb not null default '[]'::jsonb;
alter table public.orders add column if not exists gift jsonb;
alter table public.orders add column if not exists address jsonb;
alter table public.orders add column if not exists amount_paise bigint;
alter table public.orders add column if not exists artisan_paise bigint;
alter table public.orders add column if not exists razorpay_order_id text;
alter table public.orders add column if not exists razorpay_payment_id text;
alter table public.orders add column if not exists shipment_id text;
alter table public.orders add column if not exists delivered_at timestamptz;
alter table public.orders add column if not exists released_at timestamptz;
create index if not exists orders_patron on public.orders (patron_uid, created_at desc) where patron_uid is not null;
create index if not exists orders_artisan on public.orders (artisan_uid, created_at desc) where artisan_uid is not null;
create index if not exists orders_rzp on public.orders (razorpay_order_id) where razorpay_order_id is not null;
create index if not exists orders_tracking on public.orders (tracking) where tracking is not null;
create index if not exists orders_delivered on public.orders (delivered_at) where status = 'delivered';
create index if not exists orders_awaiting on public.orders (created_at) where status = 'awaiting_payment';

-- One checkout per "Pay" tap: a retried tap with the same key gets the same Razorpay order,
-- so nobody is charged twice.
create table if not exists public.checkouts (
  id uuid primary key default gen_random_uuid(),
  patron_uid uuid not null references public.profiles (id) on delete cascade,
  idem_key text not null check (char_length(idem_key) between 8 and 64),
  razorpay_order_id text,
  amount_paise bigint not null,
  status text not null default 'created' check (status in ('created', 'paid', 'failed')),
  created_at timestamptz not null default now(),
  unique (patron_uid, idem_key)
);
create index if not exists checkouts_status on public.checkouts (status, created_at);

-- A paid order adds to the patron's spend and order count for the admin.
create or replace function public.orders_user_stats() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'new' and old.status = 'awaiting_payment' and new.patron_uid is not null then
    update app_users set orders = orders + 1, spend = spend + new.amount where id = new.patron_uid::text;
  end if;
  return null;
end $$;
drop trigger if exists orders_user_stats on public.orders;
create trigger orders_user_stats after update of status on public.orders for each row execute function public.orders_user_stats();

/* ---------- daily limits (SMS codes, uploads, requests, applications) ---------- */
create table if not exists public.usage_slots (
  id bigint generated always as identity primary key,
  who text not null,
  kind text not null,
  at timestamptz not null default now()
);
create index if not exists usage_slots_who on public.usage_slots (kind, who, at desc);
create index if not exists usage_slots_kind on public.usage_slots (kind, at desc);

-- Takes one of `who`'s daily slots for `kind`, under a lock so parallel requests can't go over.
-- Also refuses when the whole project has used `p_project_max` today (a cost ceiling).
create or replace function public.take_daily_slot(p_who text, p_kind text, p_limit int, p_project_max int default null)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_kind || ':' || p_who, 0));
  if (select count(*) from usage_slots where kind = p_kind and who = p_who and at > now() - interval '1 day') >= p_limit then
    return false;
  end if;
  if p_project_max is not null and
     (select count(*) from (select 1 from usage_slots where kind = p_kind and at > now() - interval '1 day' limit p_project_max) x) >= p_project_max then
    return false;
  end if;
  insert into usage_slots (who, kind) values (p_who, p_kind);
  return true;
end $$;
revoke all on function public.take_daily_slot(text, text, int, int) from public, anon, authenticated;
grant execute on function public.take_daily_slot(text, text, int, int) to service_role;

/* ---------- push tokens: one person's phones (max 5) ---------- */
alter table public.push_tokens add column if not exists platform text;
create index if not exists push_tokens_user on public.push_tokens (user_id);
create or replace function public.push_tokens_cap() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from push_tokens where user_id = new.user_id and token in (
    select token from push_tokens where user_id = new.user_id order by updated_at desc offset 4);
  return new;
end $$;
drop trigger if exists push_tokens_cap on public.push_tokens;
create trigger push_tokens_cap after insert on public.push_tokens for each row execute function public.push_tokens_cap();

/* ---------- row-level rules for the app ---------- */
alter table public.profiles enable row level security;
alter table public.artisans enable row level security;
alter table public.artisan_accounts enable row level security;
alter table public.works enable row level security;
alter table public.follows enable row level security;
alter table public.connections enable row level security;
alter table public.asks enable row level security;
alter table public.checkouts enable row level security;
alter table public.usage_slots enable row level security;

drop policy if exists "own profile" on public.profiles;
-- Owner-only rules, with no "or staff" part: an "or" stops the database using the index, and
-- the 1 million test showed a full table read on every request. Staff read people through the
-- admin's own functions (app_users), never these tables.
create policy "own profile" on public.profiles for select to authenticated using (id = (select auth.uid()));
drop policy if exists "edit own profile" on public.profiles;
create policy "edit own profile" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists "public artisans" on public.artisans;
create policy "public artisans" on public.artisans for select to anon, authenticated using (visible or id = (select auth.uid()) or (select public.is_ops()));
drop policy if exists "edit own artisan page" on public.artisans;
create policy "edit own artisan page" on public.artisans for update to authenticated using (id = (select auth.uid()) or (select public.is_ops())) with check (id = (select auth.uid()) or (select public.is_ops()));
drop policy if exists "staff add artisans" on public.artisans;
create policy "staff add artisans" on public.artisans for insert to authenticated with check ((select public.is_ops()));

-- Artisans may edit their story and photo, never their visibility, badge or follower count.
create or replace function public.artisans_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  -- current_user, not the login's role: the database's own counters (security definer) may change these.
  if current_user = 'authenticated' and not public.is_ops() then
    new.id := old.id; new.slug := old.slug; new.visible := old.visible; new.verified := old.verified;
    new.followers := old.followers; new.created_at := old.created_at;
  end if;
  return new;
end $$;
drop trigger if exists artisans_guard on public.artisans;
create trigger artisans_guard before update on public.artisans for each row execute function public.artisans_guard();

drop policy if exists "staff accounts" on public.artisan_accounts;
create policy "staff accounts" on public.artisan_accounts for all to authenticated using ((select public.is_ops())) with check ((select public.is_ops()));

drop policy if exists "public works" on public.works;
create policy "public works" on public.works for select to anon, authenticated using (
  (status = 'live' and exists (select 1 from artisans a where a.id = artisan_id and a.visible))
  or artisan_id = (select auth.uid()) or (select public.is_ops()));
drop policy if exists "staff works" on public.works;
create policy "staff works" on public.works for all to authenticated using ((select public.is_ops())) with check ((select public.is_ops()));
-- Artisans can hide or show their own pieces; new pieces come through the review queue.
drop policy if exists "hide own works" on public.works;
create policy "hide own works" on public.works for update to authenticated using (artisan_id = (select auth.uid())) with check (artisan_id = (select auth.uid()));
create or replace function public.works_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
declare st text := new.status; sk int := new.stock;
begin
  -- current_user, not the login's role: the database's own counters (security definer) may change these.
  if current_user = 'authenticated' and not public.is_ops() then
    new := old;
    new.status := st;
    new.stock := sk;
  end if;
  return new;
end $$;
drop trigger if exists works_guard on public.works;
create trigger works_guard before update on public.works for each row execute function public.works_guard();

drop policy if exists "own follows" on public.follows;
create policy "own follows" on public.follows for select to authenticated using (patron_id = (select auth.uid()));
drop policy if exists "follow" on public.follows;
create policy "follow" on public.follows for insert to authenticated with check (
  patron_id = (select auth.uid()) and exists (select 1 from artisans a where a.id = artisan_id and a.visible));
drop policy if exists "unfollow" on public.follows;
create policy "unfollow" on public.follows for delete to authenticated using (patron_id = (select auth.uid()));

drop policy if exists "own connections" on public.connections;
create policy "own connections" on public.connections for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own asks" on public.asks;
create policy "own asks" on public.asks for select to authenticated using (patron_id = (select auth.uid()));
drop policy if exists "asks to me" on public.asks;
create policy "asks to me" on public.asks for select to authenticated using (artisan_id = (select auth.uid()));
-- New requests and answers go through the api function (limits and notifications).

drop policy if exists "own checkouts" on public.checkouts;
create policy "own checkouts" on public.checkouts for select to authenticated using (patron_uid = (select auth.uid()));
drop policy if exists "staff usage" on public.usage_slots;
create policy "staff usage" on public.usage_slots for select to authenticated using ((select public.is_ops()));

-- Table permissions for the public key and logged-in people: see 20261211170000_grants.sql (runs last).

-- One piece fewer in stock after a paid order (never below zero). Server only.
create or replace function public.works_take_stock(p_work uuid) returns void
language sql security definer set search_path = public as $$
  update works set stock = greatest(stock - 1, 0) where id = p_work;
$$;
revoke all on function public.works_take_stock(uuid) from public, anon, authenticated;
grant execute on function public.works_take_stock(uuid) to service_role;
