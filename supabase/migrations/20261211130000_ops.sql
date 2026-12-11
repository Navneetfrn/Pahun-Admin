-- Pahun operations admin (admin.pahun.in/ops): users and activity, orders, bookings,
-- custom-order requests, agents and commissions, contact inbox, NPS, push campaigns,
-- app errors, owner reminders, monthly business numbers, settings and a staff audit log.
--
-- Who writes what
--   * The Pahun API (server/) writes app_users, app_activity, orders, bookings, requests,
--     push_tokens and commissions with the service-role key.
--   * Edge Function `collect` takes the website contact form, the in-app NPS survey and app
--     error reports. Edge Function `apply` takes partner applications.
--   * Staff read and change everything else from the ops page, after signing in with their
--     password AND a 6-digit authenticator code (Supabase MFA, "aal2").
-- Safe to run again: the deploy workflow applies every migration on each run.

/* ---------- access ---------- */
-- Staff who passed the 2-step check in this session.
create or replace function public.is_ops() returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() and coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;
grant execute on function public.is_ops() to anon, authenticated;

create or replace function public.ops_guard() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_ops() then
    raise exception 'Sign in with your authenticator code to see this' using errcode = '42501';
  end if;
end $$;

/* ---------- tables ---------- */
create table if not exists public.app_users (
  id text primary key,
  role text not null default 'patron' check (role in ('patron', 'artisan')),
  name text,
  phone text,
  email text,
  city text,
  state text,
  joined_at timestamptz not null default now(),
  last_active_at timestamptz,
  active_days integer not null default 0,
  spend numeric not null default 0,     -- rupees spent (patrons) or earned (artisans)
  orders integer not null default 0,    -- orders placed (patrons) or sold (artisans)
  referred_by text,                     -- agent referral code
  push_opt_in boolean not null default false
);
create index if not exists app_users_joined on public.app_users (joined_at);
create index if not exists app_users_active on public.app_users (last_active_at);

create table if not exists public.app_activity (
  user_id text not null references public.app_users (id) on delete cascade,
  day date not null,
  primary key (user_id, day)
);
create index if not exists app_activity_day on public.app_activity (day);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  status text not null default 'new' check (status in ('new', 'packed', 'shipped', 'delivered', 'paid_out', 'cancelled')),
  patron_id text,
  patron_name text,
  patron_phone text,
  city text,
  artisan_id uuid references public.partners (id),
  artisan_name text,
  item text,
  amount numeric not null default 0,
  platform_fee numeric not null default 0,
  artisan_payout numeric not null default 0,
  paid boolean not null default false,
  payment_ref text,
  delivery_id uuid references public.partners (id),
  tracking text,
  payout_ref text,
  paid_out_at timestamptz,
  agent_code text,
  note text
);
create index if not exists orders_status on public.orders (status, created_at desc);

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  status text not null default 'request' check (status in ('request', 'unpaid', 'booked', 'done', 'cancelled')),
  kind text not null default 'Workshop',
  craft text,
  patron_name text,
  patron_phone text,
  city text,
  preferred_date date,
  people integer not null default 1,
  note text,
  artisan_id uuid references public.partners (id),
  outside_host text,
  fee numeric not null default 0,
  payment_ref text
);

create table if not exists public.requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  status text not null default 'new' check (status in ('new', 'with_artisan', 'quoted', 'won', 'lost')),
  patron_name text,
  patron_phone text,
  patron_email text,
  artisan_name text,
  craft text,
  budget numeric,
  note text
);

create table if not exists public.commissions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  agent_code text not null,
  order_id uuid references public.orders (id),
  amount numeric not null,
  pct numeric not null,
  status text not null default 'due' check (status in ('due', 'paid', 'reversed')),
  paid_ref text,
  paid_at timestamptz
);
create index if not exists commissions_agent on public.commissions (agent_code, status);

create table if not exists public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text,
  email text,
  phone text,
  topic text not null default 'General',
  message text not null,
  status text not null default 'new' check (status in ('new', 'replied', 'closed')),
  handled_by text,
  handled_at timestamptz
);

create table if not exists public.nps (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  score integer not null check (score between 0 and 10),
  comment text,
  user_id text,
  user_name text
);

create table if not exists public.app_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  platform text,
  page text,
  version text,
  message text not null,
  details text
);
create index if not exists app_errors_at on public.app_errors (at desc);

create table if not exists public.monthly_numbers (
  month date primary key check (extract(day from month) = 1),
  spend numeric check (spend >= 0),
  installs integer check (installs >= 0),
  revenue numeric check (revenue >= 0),
  mrr numeric check (mrr >= 0),
  paying integer check (paying >= 0),
  new_paying integer check (new_paying >= 0),
  updated_by text,
  updated_at timestamptz not null default now()
);

create table if not exists public.settings (
  key text primary key,
  value jsonb not null
);
insert into public.settings (key, value) values
  ('platform_fee_pct', '12'), ('booking_fee', '199'), ('agent_commission_pct', '20')
on conflict (key) do nothing;

create table if not exists public.push_tokens (
  token text primary key,
  user_id text references public.app_users (id) on delete cascade,
  updated_at timestamptz not null default now()
);

create table if not exists public.push_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  title text not null check (char_length(title) <= 65),
  body text not null check (char_length(body) <= 180),
  segment text not null default 'everyone',
  image text,
  screen text not null default 'home',
  active boolean not null default true,
  builtin boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.push_sends (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  template_id uuid references public.push_templates (id) on delete set null,
  template_name text,
  segment text,
  test boolean not null default false,
  people integer not null default 0,
  delivered integer not null default 0,
  status text not null default 'waiting' check (status in ('waiting', 'sending', 'done', 'stopped')),
  by text
);
create table if not exists public.push_log (
  user_id text not null,
  at timestamptz not null default now()
);
create index if not exists push_log_user on public.push_log (user_id, at desc);

create table if not exists public.reminders (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  title text not null,
  details text,
  due_date date,
  due_users integer,
  done boolean not null default false,
  done_at timestamptz,
  check (due_date is not null or due_users is not null)
);

create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  by text,
  what text not null,
  row_id text,
  action text not null,
  old jsonb,
  new jsonb
);
create index if not exists audit_log_at on public.audit_log (at desc);

/* ---------- built-in push templates ---------- */
insert into public.push_templates (id, name, title, body, segment, screen, builtin) values
  ('00000000-0000-4000-8000-000000000001', 'Welcome: explore crafts', 'Meet the makers of India', 'Open Explore to see 47 GI crafts and the artisans who keep them alive.', 'new7', 'explore', true),
  ('00000000-0000-4000-8000-000000000002', 'Nudge: first order', 'Something handmade for you', 'Every piece on Pahun is made by hand. Find one you love today.', 'no_orders', 'explore', true),
  ('00000000-0000-4000-8000-000000000003', 'Win-back: inactive', 'New pieces from your artisans', 'Artisans you follow have added new work since your last visit.', 'inactive14', 'home', true),
  ('00000000-0000-4000-8000-000000000004', 'Artisans: upload tip', 'Good light sells your work', 'Take photos near a window in daylight. Patrons buy what they can see clearly.', 'artisans', 'upload', true)
on conflict (id) do nothing;

/* ---------- staff audit log (written by triggers; nobody can edit it) ---------- */
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  key text := coalesce(r ->> 'id', r ->> 'key', r ->> 'month', r ->> 'email');
begin
  -- Only changes made by signed-in staff are logged; app and server writes are not staff actions.
  if auth.jwt() ->> 'email' is null then return null; end if;
  insert into audit_log (by, what, row_id, action, old, new)
  values (auth.jwt() ->> 'email', tg_table_name, key, lower(tg_op),
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['settings', 'admins', 'partners', 'orders', 'bookings', 'requests', 'commissions',
                           'push_templates', 'push_sends', 'monthly_numbers', 'reminders', 'contact_messages', 'crafts']
  loop
    execute format('drop trigger if exists audit on public.%I', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function public.audit_row()', t);
  end loop;
end $$;

/* ---------- money rules on the server ---------- */
-- Paying out needs an approved artisan with a checked payout account.
create or replace function public.orders_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare a partners;
begin
  if new.status = 'paid_out' and old.status is distinct from 'paid_out' then
    select * into a from partners where id = new.artisan_id;
    if a.id is null or a.status <> 'approved' then raise exception 'Pay out only to an approved artisan'; end if;
    if coalesce((a.checks ->> 'payout')::boolean, false) is not true then raise exception 'Check the artisan''s payout account on their partner page first'; end if;
    if coalesce(new.payout_ref, '') = '' then raise exception 'Add the payout transaction reference'; end if;
    new.paid_out_at := now();
  end if;
  if new.status = 'shipped' and new.delivery_id is not null and not exists (select 1 from partners where id = new.delivery_id and status = 'approved' and type = 'delivery') then
    raise exception 'Choose an approved delivery partner';
  end if;
  return new;
end $$;
drop trigger if exists orders_rules on public.orders;
create trigger orders_rules before update on public.orders for each row execute function public.orders_rules();

-- Commission payouts: only to an approved agent with a checked payout account, with a reference.
create or replace function public.commissions_rules() returns trigger
language plpgsql security definer set search_path = public as $$
declare a partners;
begin
  if new.status = 'paid' and old.status <> 'paid' then
    if old.amount <> new.amount then raise exception 'The amount changed. Reload and check before paying.'; end if;
    select * into a from partners where code = new.agent_code and type = 'agent';
    if a.id is null or a.status <> 'approved' then raise exception 'Pay only approved agents'; end if;
    if coalesce((a.checks ->> 'payout')::boolean, false) is not true then raise exception 'Check the agent''s payout account on their partner page first'; end if;
    if coalesce(new.paid_ref, '') = '' then raise exception 'Add the payment reference'; end if;
    new.paid_at := now();
  end if;
  return new;
end $$;
drop trigger if exists commissions_rules on public.commissions;
create trigger commissions_rules before update on public.commissions for each row execute function public.commissions_rules();

-- A cancelled order reverses the agent's commission that wasn't paid yet.
create or replace function public.orders_cancel_commission() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    update commissions set status = 'reversed' where order_id = new.id and status = 'due';
  end if;
  return null;
end $$;
drop trigger if exists orders_cancel_commission on public.orders;
create trigger orders_cancel_commission after update on public.orders for each row execute function public.orders_cancel_commission();

-- Settings stay in range.
create or replace function public.settings_rules() returns trigger
language plpgsql as $$
declare v numeric := (new.value #>> '{}')::numeric;
begin
  if new.key = 'platform_fee_pct' and (v < 0 or v > 90) then raise exception 'Platform fee must be 0 to 90%%'; end if;
  if new.key = 'booking_fee' and (v < 0 or v > 5000) then raise exception 'Booking fee must be ₹0 to ₹5,000'; end if;
  if new.key = 'agent_commission_pct' and (v < 0 or v > 50) then raise exception 'Agent commission must be 0 to 50%%'; end if;
  return new;
end $$;
drop trigger if exists settings_rules on public.settings;
create trigger settings_rules before insert or update on public.settings for each row execute function public.settings_rules();

/* ---------- row level security: staff with the 2-step code only ---------- */
do $$
declare t text;
begin
  foreach t in array array['app_users', 'app_activity', 'orders', 'bookings', 'requests', 'commissions', 'contact_messages',
                           'nps', 'app_errors', 'monthly_numbers', 'settings', 'push_tokens', 'push_templates', 'push_sends',
                           'push_log', 'reminders', 'audit_log']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "ops staff" on public.%I', t);
    if t in ('audit_log', 'app_errors', 'push_log', 'push_tokens', 'app_activity', 'nps') then
      -- read-only from the admin
      execute format('create policy "ops staff" on public.%I for select to authenticated using ((select public.is_ops()))', t);
    else
      execute format('create policy "ops staff" on public.%I for all to authenticated using ((select public.is_ops())) with check ((select public.is_ops()))', t);
    end if;
  end loop;
end $$;

-- Partner approvals move to the 2-step rule as well.
drop policy if exists "staff manage partners" on public.partners;
create policy "staff manage partners" on public.partners for all to authenticated using ((select public.is_ops())) with check ((select public.is_ops()));
drop policy if exists "staff read partner history" on public.partner_events;
create policy "staff read partner history" on public.partner_events for select to authenticated using ((select public.is_ops()));

/* ---------- numbers for the dashboard (counted in the database) ---------- */
create or replace function public.ops_daily(p_days integer) returns table (
  day date, new_users integer, total_users integer, active integer, repeat integer, orders integer
)
language plpgsql stable security definer set search_path = public as $$
begin
  perform ops_guard();
  return query
  with days as (
    select d::date as day from generate_series(current_date - (greatest(p_days, 1) - 1), current_date, interval '1 day') d
  ),
  firsts as (select user_id, min(a.day) as first_day from app_activity a group by user_id)
  select
    days.day,
    (select count(*)::int from app_users u where u.joined_at::date = days.day),
    (select count(*)::int from app_users u where u.joined_at::date <= days.day),
    (select count(*)::int from app_activity a where a.day = days.day),
    (select count(*)::int from app_activity a join firsts f using (user_id) where a.day = days.day and f.first_day < days.day),
    (select count(*)::int from orders o where o.created_at::date = days.day and o.status <> 'cancelled')
  from days order by days.day;
end $$;

create or replace function public.ops_tiles() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  perform ops_guard();
  with firsts as (select user_id, min(day) as first_day from app_activity group by user_id)
  select jsonb_build_object(
    'users', (select count(*) from app_users),
    'usersToday', (select count(*) from app_users where joined_at::date = current_date),
    'usersPrev', (select count(*) from app_users where joined_at < now() - interval '7 days'),
    'patrons', (select count(*) from app_users where role = 'patron'),
    'artisans', (select count(*) from app_users where role = 'artisan'),
    'activeToday', (select count(*) from app_activity where day = current_date),
    'activeYesterday', (select count(*) from app_activity where day = current_date - 1),
    'repeatToday', (select count(*) from app_activity a join firsts f using (user_id) where a.day = current_date and f.first_day < current_date),
    'active7', (select count(distinct user_id) from app_activity where day > current_date - 7),
    'active7Prev', (select count(distinct user_id) from app_activity where day > current_date - 14 and day <= current_date - 7),
    'orders', (select count(*) from orders where status <> 'cancelled'),
    'ordersWeek', (select count(*) from orders where status <> 'cancelled' and created_at > now() - interval '7 days'),
    'gmv', (select coalesce(sum(amount), 0) from orders where status <> 'cancelled' and paid),
    'requests', (select count(*) from requests),
    'requestsOpen', (select count(*) from requests where status in ('new', 'with_artisan', 'quoted')),
    'bands', (select jsonb_object_agg(band, n) from (
      select case when spend < 1000 then 'Under ₹1,000' when spend < 5000 then '₹1,000–5,000'
                  when spend < 25000 then '₹5,000–25,000' else '₹25,000+' end as band, count(*) as n
      from app_users where role = 'patron' group by 1) b),
    'updatedAt', now()
  ) into out;
  return out;
end $$;

-- KPIs for one month (first day of the month). Money KPIs use monthly_numbers typed in by staff.
create or replace function public.ops_kpis(p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  m0 date := date_trunc('month', p_month)::date;
  m1 date := (date_trunc('month', p_month) + interval '1 month')::date;
  mn monthly_numbers;
  mau numeric; dau_avg numeric; dau_today numeric; churn numeric; activation numeric;
  d1 numeric; d7 numeric; d30 numeric; nps numeric; nps_n int; viral numeric; top jsonb;
  prev_mn monthly_numbers;
begin
  perform ops_guard();
  select * into mn from monthly_numbers where month = m0;
  select * into prev_mn from monthly_numbers where month = (m0 - interval '1 month')::date;
  select count(distinct user_id) into mau from app_activity where day >= m0 and day < m1;
  select count(*) into dau_today from app_activity where day = current_date;
  select avg(n) into dau_avg from (select count(*) n from app_activity where day > current_date - 30 group by day) x;
  -- churn: active 31–60 days ago, not seen in the last 30 days
  select case when count(*) = 0 then null else 100.0 * count(*) filter (where not exists (
           select 1 from app_activity b where b.user_id = a.user_id and b.day > current_date - 30)) / count(*) end
    into churn from (select distinct user_id from app_activity where day between current_date - 60 and current_date - 31) a;
  -- activation: joined in the last 30 days and placed an order (or, for artisans, made a sale) within 7 days
  select case when count(*) = 0 then null else 100.0 * count(*) filter (where exists (
           select 1 from orders o where (o.patron_id = u.id) and o.created_at < u.joined_at + interval '7 days')) / count(*) end
    into activation from app_users u where u.joined_at > now() - interval '30 days' and u.role = 'patron';
  -- retention: users who joined 31–90 days ago and came back on day 1, 7, 30
  select case when count(*) = 0 then null else 100.0 * count(*) filter (where exists (select 1 from app_activity a where a.user_id = u.id and a.day = u.joined_at::date + 1)) / count(*) end,
         case when count(*) = 0 then null else 100.0 * count(*) filter (where exists (select 1 from app_activity a where a.user_id = u.id and a.day = u.joined_at::date + 7)) / count(*) end,
         case when count(*) = 0 then null else 100.0 * count(*) filter (where exists (select 1 from app_activity a where a.user_id = u.id and a.day = u.joined_at::date + 30)) / count(*) end
    into d1, d7, d30 from app_users u where u.joined_at between now() - interval '90 days' and now() - interval '31 days';
  select count(*), case when count(*) = 0 then null else
           100.0 * (count(*) filter (where score >= 9) - count(*) filter (where score <= 6)) / count(*) end
    into nps_n, nps from public.nps where created_at > now() - interval '90 days';
  select case when count(*) filter (where referred_by is null and joined_at < m0) = 0 then null else
           count(*) filter (where referred_by is not null and joined_at >= m0 and joined_at < m1)::numeric
           / count(*) filter (where referred_by is null and joined_at < m0) end
    into viral from app_users;
  select coalesce(jsonb_agg(t), '[]'::jsonb) into top from (
    select u.referred_by as code, p.name, count(*) as people from app_users u
    left join partners p on p.code = u.referred_by
    where u.referred_by is not null group by 1, 2 order by 3 desc limit 5) t;

  return jsonb_build_object(
    'month', m0, 'numbers', to_jsonb(mn), 'prevNumbers', to_jsonb(prev_mn),
    'mau', mau, 'dauToday', dau_today, 'dauAvg', dau_avg, 'churn', churn, 'activation', activation,
    'd1', d1, 'd7', d7, 'd30', d30, 'nps', nps, 'npsAnswers', nps_n, 'viral', viral, 'topInviters', top,
    'newUsers', (select count(*) from app_users where joined_at >= m0 and joined_at < m1)
  );
end $$;

-- Last 12 months for the monthly table.
create or replace function public.ops_months() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  perform ops_guard();
  with months as (
    select (date_trunc('month', current_date) - (n || ' months')::interval)::date as m from generate_series(0, 11) n
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'month', months.m,
    'newUsers', (select count(*) from app_users where joined_at >= months.m and joined_at < months.m + interval '1 month'),
    'mau', (select count(distinct user_id) from app_activity where day >= months.m and day < months.m + interval '1 month'),
    'numbers', (select to_jsonb(x) from monthly_numbers x where x.month = months.m)
  ) order by months.m desc), '[]'::jsonb) into out from months;
  return out;
end $$;

-- One page of users, searched, filtered and sorted in the database.
create or replace function public.ops_users(
  p_q text default '', p_status text default '', p_band text default '', p_role text default '',
  p_sort text default 'newest', p_page integer default 0, p_size integer default 50
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  perform ops_guard();
  with u as (
    select x.*,
      case when x.orders = 0 and x.role = 'patron' and x.last_active_at > now() - interval '30 days' then 'new'
           when x.last_active_at > now() - interval '7 days' then 'active'
           when x.last_active_at > now() - interval '30 days' then 'slowing'
           else 'inactive' end as activity,
      case when x.spend < 1000 then 'Under ₹1,000' when x.spend < 5000 then '₹1,000–5,000'
           when x.spend < 25000 then '₹5,000–25,000' else '₹25,000+' end as band
    from app_users x
  ), f as (
    select * from u
    where (p_q = '' or name ilike '%' || p_q || '%' or email ilike '%' || p_q || '%' or phone ilike '%' || p_q || '%' or city ilike '%' || p_q || '%')
      and (p_status = '' or activity = p_status or (p_status = 'nudge' and activity <> 'active'))
      and (p_band = '' or band = p_band)
      and (p_role = '' or role = p_role)
  )
  select jsonb_build_object(
    'total', (select count(*) from f),
    'counts', (select jsonb_object_agg(activity, n) from (select activity, count(*) n from u group by 1) c),
    'rows', coalesce((select jsonb_agg(r) from (
      select * from f order by
        case when p_sort = 'value' then spend end desc nulls last,
        case when p_sort = 'days' then active_days end desc nulls last,
        case when p_sort = 'recent' then last_active_at end desc nulls last,
        case when p_sort = 'name' then name end asc,
        joined_at desc
      offset greatest(p_page, 0) * least(greatest(p_size, 1), 100000) limit least(greatest(p_size, 1), 100000)) r), '[]'::jsonb),
    'updatedAt', now()
  ) into out;
  return out;
end $$;

-- Agents with their referral results.
create or replace function public.ops_agents() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  perform ops_guard();
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'code', p.code,
    'referred', (select count(*) from app_users u where u.referred_by = p.code and p.code is not null),
    'activeRef', (select count(*) from app_users u where u.referred_by = p.code and p.code is not null and u.last_active_at > now() - interval '7 days'),
    'payingRef', (select count(*) from app_users u where u.referred_by = p.code and p.code is not null and u.orders > 0),
    'earned', (select coalesce(sum(amount), 0) from commissions c where c.agent_code = p.code and c.status <> 'reversed'),
    'due', (select coalesce(sum(amount), 0) from commissions c where c.agent_code = p.code and c.status = 'due'),
    'paid', (select coalesce(sum(amount), 0) from commissions c where c.agent_code = p.code and c.status = 'paid')
  )), '[]'::jsonb) into out from partners p where p.type = 'agent';
  return out;
end $$;

-- People in a push audience right now.
create or replace function public.ops_segment_ids(p_segment text) returns setof text
language sql stable security definer set search_path = public as $$
  select u.id from app_users u
  where u.push_opt_in
    and case p_segment
      when 'everyone' then true
      when 'patrons' then u.role = 'patron'
      when 'artisans' then u.role = 'artisan'
      when 'new7' then u.joined_at > now() - interval '7 days'
      when 'no_orders' then u.role = 'patron' and u.orders = 0
      when 'one_two' then u.role = 'patron' and u.orders between 1 and 2
      when 'no_city' then coalesce(u.city, '') = ''
      when 'inactive14' then coalesce(u.last_active_at, u.joined_at) < now() - interval '14 days'
      when 'big_spenders' then u.spend >= 25000
      else false end;
$$;
revoke execute on function public.ops_segment_ids(text) from public, anon, authenticated;
grant execute on function public.ops_segment_ids(text) to service_role;

create or replace function public.ops_segment_sizes() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb := '{}'::jsonb; s text;
begin
  perform ops_guard();
  foreach s in array array['everyone', 'patrons', 'artisans', 'new7', 'no_orders', 'one_two', 'no_city', 'inactive14', 'big_spenders'] loop
    out := out || jsonb_build_object(s, (select count(*) from ops_segment_ids(s)));
  end loop;
  return out;
end $$;

grant execute on function public.ops_daily(integer), public.ops_tiles(), public.ops_kpis(date), public.ops_months(),
  public.ops_users(text, text, text, text, text, integer, integer), public.ops_agents(), public.ops_segment_sizes()
  to authenticated;
revoke execute on function public.ops_guard() from public, anon;
grant execute on function public.ops_guard() to authenticated;
