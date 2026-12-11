-- Pahun at scale: the admin reads small ready-made tables, lists come 50 rows at a time,
-- anything that reaches many people goes through a queue, an alarm emails the owner, and
-- timed jobs each finish in well under a minute. Rules from the New app checklist.
-- Safe to run again: the deploy workflow applies every migration on each run.

/* ---------- extensions the timed jobs need (off on a new Supabase project) ---------- */
-- Only where the server offers them, so the blank-database test without them still runs.
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'supabase_vault') then
    create extension if not exists supabase_vault with schema vault;
  end if;
end $$;

/* ---------- ready-made numbers for the admin ---------- */
create table if not exists public.ops_cache (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.ops_daily_stats (
  day date primary key,
  new_users integer not null default 0,
  total_users integer not null default 0,
  active integer not null default 0,
  repeat integer not null default 0,
  orders integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.ops_cache enable row level security;
alter table public.ops_daily_stats enable row level security;
drop policy if exists "ops staff" on public.ops_cache;
create policy "ops staff" on public.ops_cache for select to authenticated using ((select public.is_ops()));
drop policy if exists "ops staff" on public.ops_daily_stats;
create policy "ops staff" on public.ops_daily_stats for select to authenticated using ((select public.is_ops()));

create index if not exists app_users_joined_day on public.app_users (((joined_at at time zone 'UTC')::date));
create index if not exists orders_created on public.orders (created_at) where status not in ('cancelled', 'awaiting_payment');
create index if not exists app_activity_user_day on public.app_activity (user_id, day);
create index if not exists orders_created_desc on public.orders (created_at desc);
create index if not exists orders_patron_id on public.orders (patron_id, created_at) where patron_id is not null;

create or replace function public.ops_cache_put(p_key text, p_value jsonb) returns void
language sql security definer set search_path = public as $$
  insert into ops_cache (key, value, updated_at) values (p_key, p_value, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
$$;

create or replace function public.ops_tiles_calc() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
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

create or replace function public.ops_kpis_calc(p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  m0 date := date_trunc('month', p_month)::date;
  m1 date := (date_trunc('month', p_month) + interval '1 month')::date;
  mn monthly_numbers;
  mau numeric; dau_avg numeric; dau_today numeric; churn numeric; activation numeric;
  d1 numeric; d7 numeric; d30 numeric; nps numeric; nps_n int; viral numeric; top jsonb;
  prev_mn monthly_numbers;
begin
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

create or replace function public.ops_months_calc() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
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

-- One day's row of the daily chart. Each piece uses an index; a day at 1M users takes well under a second.
create or replace function public.ops_day_calc(p_day date) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into ops_daily_stats (day, new_users, total_users, active, repeat, orders, updated_at)
  select p_day,
    (select count(*) from app_users where (joined_at at time zone 'UTC')::date = p_day),
    (select count(*) from app_users where (joined_at at time zone 'UTC')::date <= p_day),
    (select count(*) from app_activity where day = p_day),
    (select count(*) from app_activity a where a.day = p_day and exists (select 1 from app_activity b where b.user_id = a.user_id and b.day < p_day)),
    (select count(*) from orders where created_at >= p_day and created_at < p_day + 1 and status not in ('cancelled', 'awaiting_payment')),
    now()
  on conflict (day) do update set new_users = excluded.new_users, total_users = excluded.total_users, active = excluded.active,
    repeat = excluded.repeat, orders = excluded.orders, updated_at = now();
end $$;

-- How many people are in each activity group (the Users page chips), counted with index range scans.
create or replace function public.ops_activity_calc() returns jsonb
language sql stable security definer set search_path = public as $$
  with c as (
    select
      (select count(*) from app_users where role = 'patron' and orders = 0 and last_active_at > now() - interval '30 days') as new_,
      (select count(*) from app_users where last_active_at > now() - interval '7 days') as a7,
      (select count(*) from app_users where role = 'patron' and orders = 0 and last_active_at > now() - interval '7 days') as new7,
      (select count(*) from app_users where last_active_at > now() - interval '30 days') as a30,
      (select count(*) from app_users) as total
  )
  select jsonb_build_object('new', new_, 'active', a7 - new7, 'slowing', (a30 - a7) - (new_ - new7), 'inactive', total - a30) from c;
$$;

-- Every 15 minutes: today's and yesterday's chart rows, the tiles and the activity groups.
create or replace function public.ops_stats_tick() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform ops_day_calc(current_date);
  perform ops_day_calc(current_date - 1);
  perform ops_cache_put('tiles', ops_tiles_calc());
  perform ops_cache_put('activity', ops_activity_calc());
end $$;

-- Once a night at a quiet hour: fill any missing chart days (at most 30 a night), monthly
-- table and KPIs for the last 12 months.
create or replace function public.ops_stats_nightly() returns void
language plpgsql security definer set search_path = public as $$
declare d date; n int := 0;
begin
  for d in select g::date from generate_series(current_date - 400, current_date - 2, interval '1 day') g
           where not exists (select 1 from ops_daily_stats s where s.day = g::date) order by g desc loop
    perform ops_day_calc(d);
    n := n + 1;
    exit when n >= 30;
  end loop;
  -- Yesterday's numbers are final now; recount them once.
  perform ops_day_calc(current_date - 1);
  perform ops_cache_put('months', ops_months_calc());
end $$;

-- KPIs for the last three months: their own night job, so each stays well under a minute.
create or replace function public.ops_kpis_nightly() returns void
language plpgsql security definer set search_path = public as $$
declare m date;
begin
  for m in select (date_trunc('month', current_date) - (k || ' months')::interval)::date from generate_series(0, 2) k loop
    perform ops_cache_put('kpis:' || m, ops_kpis_calc(m));
  end loop;
end $$;

/* ---------- what the admin pages call: read-only, instant ---------- */
create or replace function public.ops_tiles() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform ops_guard();
  return coalesce((select value || jsonb_build_object('updatedAt', updated_at) from ops_cache where key = 'tiles'), '{}'::jsonb);
end $$;

create or replace function public.ops_daily(p_days integer) returns table (
  day date, new_users integer, total_users integer, active integer, repeat integer, orders integer
)
language plpgsql stable security definer set search_path = public as $$
begin
  perform ops_guard();
  return query
    select g::date, coalesce(s.new_users, 0), coalesce(s.total_users, 0), coalesce(s.active, 0), coalesce(s.repeat, 0), coalesce(s.orders, 0)
    from generate_series(current_date - (least(greatest(p_days, 1), 400) - 1), current_date, interval '1 day') g
    left join ops_daily_stats s on s.day = g::date
    order by 1;
end $$;

create or replace function public.ops_months() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform ops_guard();
  return coalesce((select value from ops_cache where key = 'months'), '[]'::jsonb);
end $$;

-- KPIs: the last three months are kept ready; older months are worked out on request with a
-- 10-second limit, then kept.
create or replace function public.ops_kpis(p_month date) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare k text := 'kpis:' || date_trunc('month', p_month)::date; v jsonb;
begin
  perform ops_guard();
  select value into v from ops_cache where key = k;
  if v is not null then return v; end if;
  set local statement_timeout = '10s';
  v := ops_kpis_calc(p_month);
  perform ops_cache_put(k, v);
  return v;
end $$;

-- One page of users. Search uses the trigram index; each sort has its own index; the total is
-- counted only up to 10,000 ("10,000+"), never over millions.
create or replace function public.ops_users(
  p_q text default '', p_status text default '', p_band text default '', p_role text default '',
  p_sort text default 'newest', p_page integer default 0, p_size integer default 50
) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  size int := least(greatest(coalesce(p_size, 50), 1), 1000);
  off int := least(greatest(coalesce(p_page, 0), 0) * size, 10000);
  q text := lower(trim(coalesce(p_q, '')));
  w text := 'true';
  ord text;
  rows jsonb; total int;
  is_new text := '(x.role = ''patron'' and x.orders = 0 and x.last_active_at > now() - interval ''30 days'')';
begin
  perform ops_guard();
  if q <> '' then w := w || format(' and x.search like %L', '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%'); end if;
  if p_role in ('patron', 'artisan') then w := w || format(' and x.role = %L', p_role); end if;
  w := w || case p_status
    when 'new' then ' and ' || is_new
    when 'active' then ' and x.last_active_at > now() - interval ''7 days'' and not ' || is_new
    when 'slowing' then ' and x.last_active_at > now() - interval ''30 days'' and x.last_active_at <= now() - interval ''7 days'' and not ' || is_new
    when 'inactive' then ' and (x.last_active_at is null or x.last_active_at <= now() - interval ''30 days'')'
    when 'nudge' then ' and not (x.last_active_at > now() - interval ''7 days'' and not ' || is_new || ')'
    else '' end;
  w := w || case p_band
    when 'Under ₹1,000' then ' and x.spend < 1000'
    when '₹1,000–5,000' then ' and x.spend >= 1000 and x.spend < 5000'
    when '₹5,000–25,000' then ' and x.spend >= 5000 and x.spend < 25000'
    when '₹25,000+' then ' and x.spend >= 25000'
    else '' end;
  ord := case p_sort
    when 'value' then 'x.spend desc, x.joined_at desc'
    when 'days' then 'x.active_days desc, x.joined_at desc'
    when 'recent' then 'x.last_active_at desc nulls last, x.joined_at desc'
    when 'name' then 'x.name, x.joined_at desc'
    else 'x.joined_at desc' end;

  execute format($q$
    select coalesce(jsonb_agg(r), '[]'::jsonb) from (
      select x.id, x.role, x.name, x.phone, x.email, x.city, x.state, x.joined_at, x.last_active_at, x.active_days,
             x.spend, x.orders, x.referred_by, x.push_opt_in,
             case when %1$s then 'new' when x.last_active_at > now() - interval '7 days' then 'active'
                  when x.last_active_at > now() - interval '30 days' then 'slowing' else 'inactive' end as activity,
             case when x.spend < 1000 then 'Under ₹1,000' when x.spend < 5000 then '₹1,000–5,000'
                  when x.spend < 25000 then '₹5,000–25,000' else '₹25,000+' end as band
      from app_users x where %2$s order by %3$s offset %4$s limit %5$s) r $q$, is_new, w, ord, off, size) into rows;
  execute format('select count(*) from (select 1 from app_users x where %s limit 10001) c', w) into total;

  return jsonb_build_object('total', total, 'totalCapped', total > 10000, 'rows', rows,
    'counts', coalesce((select value from ops_cache where key = 'activity'), '{}'::jsonb),
    'updatedAt', now());
end $$;

/* ---------- push audiences: counted ahead of time, sent in batches ---------- */
create index if not exists follows_artisan_patron on public.follows (artisan_id, patron_id);
create index if not exists push_log_at on public.push_log (at);

-- Does this person belong to the audience? (Same rules as before, one row at a time.)
create or replace function public.ops_segment_match(p_segment text, u public.app_users) returns boolean
language sql stable set search_path = public as $$
  select case p_segment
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

create or replace function public.ops_segment_ids(p_segment text) returns setof text
language sql stable security definer set search_path = public as $$
  select u.id from app_users u where u.push_opt_in and ops_segment_match(p_segment, u);
$$;
revoke execute on function public.ops_segment_ids(text) from public, anon, authenticated;

-- Every 3 hours: audience sizes, so the admin sees "about 812,000 people" at once.
create or replace function public.ops_segments_calc() returns void
language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  select jsonb_build_object(
    'everyone', count(*),
    'patrons', count(*) filter (where role = 'patron'),
    'artisans', count(*) filter (where role = 'artisan'),
    'new7', count(*) filter (where joined_at > now() - interval '7 days'),
    'no_orders', count(*) filter (where role = 'patron' and orders = 0),
    'one_two', count(*) filter (where role = 'patron' and orders between 1 and 2),
    'no_city', count(*) filter (where coalesce(city, '') = ''),
    'inactive14', count(*) filter (where coalesce(last_active_at, joined_at) < now() - interval '14 days'),
    'big_spenders', count(*) filter (where spend >= 25000)
  ) into out from app_users where push_opt_in;
  perform ops_cache_put('segments', out);
end $$;

create or replace function public.ops_segment_sizes() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform ops_guard();
  return coalesce((select value || jsonb_build_object('updatedAt', updated_at) from ops_cache where key = 'segments'), '{}'::jsonb);
end $$;

-- The queue. The admin's Send button and an artisan's "Notify followers" only add a job and
-- return at once; push-worker sends it 500 people at a time.
create table if not exists public.push_jobs (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('campaign', 'followers')),
  send_id uuid references public.push_sends (id) on delete set null,
  segment text,
  artisan_id uuid references public.artisans (id) on delete cascade,
  title text not null check (char_length(title) <= 65),
  body text not null check (char_length(body) <= 180),
  data jsonb not null default '{}'::jsonb,
  cursor text,
  people integer not null default 0,
  sent integer not null default 0,
  failed integer not null default 0,
  status text not null default 'waiting' check (status in ('waiting', 'done', 'failed', 'stopped')),
  locked_until timestamptz,
  last_error text,
  created_by text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists push_jobs_waiting on public.push_jobs (created_at) where status = 'waiting';
create index if not exists push_jobs_artisan on public.push_jobs (artisan_id, created_at desc) where kind = 'followers';
alter table public.push_jobs enable row level security;
drop policy if exists "ops staff" on public.push_jobs;
create policy "ops staff" on public.push_jobs for select to authenticated using ((select public.is_ops()));

-- Takes the oldest waiting job for `p_seconds`; if the worker dies, the next run takes over.
-- skip locked: two workers never take the same job.
create or replace function public.push_job_claim(p_seconds int default 100) returns setof public.push_jobs
language sql security definer set search_path = public as $$
  update push_jobs set locked_until = now() + make_interval(secs => p_seconds)
  where id = (select id from push_jobs where status = 'waiting' and (locked_until is null or locked_until < now())
              order by created_at limit 1 for update skip locked)
  returning *;
$$;

-- Next batch of a job: people after `p_after` (by id). A campaign looks at a window of at most
-- 5,000 accounts a call, so a narrow audience never makes one call slow; people who had a
-- campaign in the last 3 days, switched "tips and updates" off or have no phone are skipped.
create or replace function public.push_batch(p_job bigint, p_limit int default 500)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare j push_jobs; out jsonb; last text;
begin
  select * into j from push_jobs where id = p_job;
  if j.kind = 'campaign' then
    with win as (
      select u.* from app_users u where u.id > coalesce(j.cursor, '') order by u.id limit 5000
    ), pick as (
      select w.id from win w
      where w.push_opt_in and w.push_updates and ops_segment_match(j.segment, w)
        and not exists (select 1 from push_log l where l.user_id = w.id and l.at > now() - interval '3 days')
      order by w.id limit p_limit
    )
    select (select max(id) from win), (select coalesce(jsonb_agg(jsonb_build_object('u', t.user_id, 't', t.token)), '[]'::jsonb)
             from push_tokens t where t.user_id in (select id from pick))
      into last, out;
    -- Fewer people than the window means this was the last batch.
    if (select count(*) from (select 1 from app_users u where u.id > coalesce(last, '') limit 1) x) = 0 then last := null; end if;
    return jsonb_build_object('rows', out, 'last', last, 'people', (select count(distinct x ->> 'u') from jsonb_array_elements(out) x));
  else
    with pick as (
      select f.patron_id from follows f join profiles p on p.id = f.patron_id and p.push_followed
      where f.artisan_id = j.artisan_id and f.patron_id::text > coalesce(j.cursor, '')
      order by f.patron_id limit p_limit
    )
    select (select max(patron_id::text) from pick),
           (select coalesce(jsonb_agg(jsonb_build_object('u', t.user_id, 't', t.token)), '[]'::jsonb)
              from push_tokens t where t.user_id in (select patron_id::text from pick))
      into last, out;
    return jsonb_build_object('rows', out, 'last', case when (select count(*) from (select 1 from follows f where f.artisan_id = j.artisan_id and f.patron_id::text > coalesce(last, '~') limit 1) x) = 0 then null else last end,
      'people', (select count(distinct x ->> 'u') from jsonb_array_elements(out) x));
  end if;
end $$;

revoke all on function public.ops_cache_put(text, jsonb), public.ops_tiles_calc(), public.ops_kpis_calc(date), public.ops_months_calc(),
  public.ops_day_calc(date), public.ops_activity_calc(), public.ops_stats_tick(), public.ops_stats_nightly(), public.ops_kpis_nightly(), public.ops_segments_calc(),
  public.push_job_claim(int), public.push_batch(bigint, int) from public, anon, authenticated;
grant execute on function public.push_job_claim(int), public.push_batch(bigint, int), public.ops_segments_calc() to service_role;
grant execute on function public.ops_tiles(), public.ops_daily(integer), public.ops_months(), public.ops_kpis(date),
  public.ops_users(text, text, text, text, text, integer, integer), public.ops_segment_sizes() to authenticated;

/* ---------- alarms ---------- */
create table if not exists public.alert_state (
  key text primary key,
  last_sent timestamptz,
  last_ok timestamptz,
  detail jsonb
);
alter table public.alert_state enable row level security;
drop policy if exists "ops staff" on public.alert_state;
create policy "ops staff" on public.alert_state for select to authenticated using ((select public.is_ops()));

-- What health-watch looks at, in one call.
create or replace function public.health_snapshot() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'errors_last_hour', (select count(*) from app_errors where at > now() - interval '1 hour'),
    'errors_last_day', (select count(*) from app_errors where at > now() - interval '1 day'),
    'cron_failures_last_day', coalesce((select jsonb_agg(jsonb_build_object('job', j.jobname, 'at', d.start_time, 'message', left(d.return_message, 200)) order by d.start_time desc)
        from cron.job_run_details d join cron.job j using (jobid)
        where d.status = 'failed' and d.start_time > now() - interval '1 day'), '[]'::jsonb),
    'stuck_paid_orders', (select count(*) from checkouts c where c.status = 'paid' and exists (
        select 1 from orders o where o.checkout_id = c.id and o.status = 'awaiting_payment') and c.created_at < now() - interval '15 minutes'),
    'push_jobs_stuck', (select count(*) from push_jobs where status = 'waiting' and created_at < now() - interval '2 hours'),
    'stats_age_minutes', (select extract(epoch from now() - updated_at) / 60 from ops_cache where key = 'tiles'),
    'reconcile_last_ok', (select last_ok from alert_state where key = 'reconcile'),
    'users', (select (value ->> 'users')::bigint from ops_cache where key = 'tiles'),
    'connections', (select count(*) from pg_stat_activity),
    'max_connections', current_setting('max_connections')::int,
    'long_queries', (select count(*) from pg_stat_activity where state = 'active' and now() - query_start > interval '1 minute'
                     and query not ilike '%pg_stat_activity%')
  );
$$;
revoke all on function public.health_snapshot() from public, anon, authenticated;
grant execute on function public.health_snapshot() to service_role;

-- Owner reminders that are due (a date passed, or the user count reached). Repeat weekly until done.
create or replace function public.reminders_due() returns setof public.reminders
language sql stable security definer set search_path = public as $$
  select r.* from reminders r where not r.done and (
    (r.due_date is not null and r.due_date <= current_date) or
    (r.due_users is not null and r.due_users <= coalesce((select (value ->> 'users')::bigint from ops_cache where key = 'tiles'), 0)));
$$;
revoke all on function public.reminders_due() from public, anon, authenticated;
grant execute on function public.reminders_due() to service_role;

-- Growth steps written down, emailed when reached (edit them on the admin's Reminders page).
insert into public.reminders (id, title, details, due_users) values
  ('00000000-0000-4000-9000-000000000001', 'Move the database to the Small server', 'Supabase > Project Settings > Compute and Disk > Small. Do it at a quiet hour; it restarts the database for about 2 minutes.', 40000),
  ('00000000-0000-4000-9000-000000000002', 'Move the database to the Large server and run the 1 million load test again', 'Large compute before 200,000 people. Run the load test (docs/load-test.md) on a copy first.', 150000)
on conflict (id) do nothing;

/* ---------- old data pruned on a schedule ---------- */
create or replace function public.prune_old() returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from usage_slots where id in (select id from usage_slots where at < now() - interval '2 days' limit 50000);
  delete from push_log where ctid in (select ctid from push_log where at < now() - interval '30 days' limit 50000);
  delete from app_errors where id in (select id from app_errors where at < now() - interval '90 days' limit 50000);
  delete from push_jobs where status <> 'waiting' and created_at < now() - interval '90 days';
  delete from app_activity where ctid in (select ctid from app_activity where day < current_date - 800 limit 50000);
  -- Orders that were never paid: dropped after 2 days.
  delete from orders where status = 'awaiting_payment' and created_at < now() - interval '2 days';
  delete from checkouts where status <> 'paid' and created_at < now() - interval '2 days';
end $$;
revoke all on function public.prune_old() from public, anon, authenticated;

/* ---------- timed jobs (pg_cron) ---------- */
-- pg_cron calls Edge Functions with a random token the database made for itself and keeps in
-- Vault ("cron_token"); nobody handles the service key. The functions check it with
-- check_cron_token(). The project address is stored in Vault as "project_url" by the deploy workflow.
do $$ begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'cron_token') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'cron_token');
  end if;
end $$;

create or replace function public.check_cron_token(p_token text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'cron_token' and decrypted_secret = p_token);
$$;
revoke all on function public.check_cron_token(text) from public, anon, authenticated;
grant execute on function public.check_cron_token(text) to service_role;

create or replace function public.cron_call(p_function text) returns bigint
language plpgsql security definer set search_path = public as $$
declare base text; tok text;
begin
  select decrypted_secret into base from vault.decrypted_secrets where name = 'project_url';
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'cron_token';
  if base is null or tok is null then return null; end if;
  return net.http_post(url := base || '/functions/v1/' || p_function, body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', tok), timeout_milliseconds := 55000);
end $$;
revoke all on function public.cron_call(text) from public, anon, authenticated;

-- Each job scheduled once by name (re-running this file replaces, never duplicates).
select cron.schedule('ops-stats', '*/15 * * * *', $$set statement_timeout = '50s'; select public.ops_stats_tick()$$);
select cron.schedule('ops-stats-nightly', '10 22 * * *', $$set statement_timeout = '55s'; select public.ops_stats_nightly()$$);  -- 03:40 IST
select cron.schedule('ops-kpis-nightly', '30 22 * * *', $$set statement_timeout = '55s'; select public.ops_kpis_nightly()$$);  -- 04:00 IST
select cron.schedule('ops-segments', '20 */3 * * *', $$set statement_timeout = '55s'; select public.ops_segments_calc()$$);
select cron.schedule('push-worker', '* * * * *', $$select public.cron_call('push-worker') where exists (select 1 from public.push_jobs where status = 'waiting')$$);
select cron.schedule('health-watch', '*/15 * * * *', $$select public.cron_call('health-watch')$$);
select cron.schedule('orders-jobs', '5 * * * *', $$select public.cron_call('jobs')$$);   -- auto-release, unpaid clean-up, daily Razorpay check
select cron.schedule('prune-old', '30 21 * * 0', $$set statement_timeout = '55s'; select public.prune_old()$$);  -- Monday 03:00 IST
