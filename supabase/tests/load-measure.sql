-- Times every admin screen, a person's own lists, search, the notification queue and each
-- background job, after load-fill.sql. Pass marks (New app checklist): admin screen < 0.5 s,
-- own list < 0.2 s, search < 0.1 s, one notification batch < 1 s, any background job < 60 s.
\set ON_ERROR_STOP 1
set statement_timeout = '120s';
create temp table r (what text, ms numeric, mark numeric);
grant all on r to authenticated;
create or replace function pg_temp.t(what text, sql text, mark numeric, claims text default null) returns void language plpgsql as $$
declare t0 timestamptz; ms numeric; best numeric := null; i int;
begin
  for i in 1..3 loop  -- best of 3, like a warm server
    if claims is not null then perform set_config('request.jwt.claims', claims, true); end if;
    t0 := clock_timestamp();
    execute sql;
    ms := extract(epoch from clock_timestamp() - t0) * 1000;
    best := least(coalesce(best, ms), ms);
  end loop;
  insert into r values (what, round(best, 1), mark);
end $$;

-- Background jobs (one run each).
create or replace function pg_temp.once(what text, sql text, mark numeric) returns void language plpgsql as $$
declare t0 timestamptz := clock_timestamp();
begin
  execute sql;
  insert into r values (what, round(extract(epoch from clock_timestamp() - t0) * 1000, 1), mark);
end $$;

select pg_temp.once('job: ops-stats (every 15 min)', 'select public.ops_stats_tick()', 60000);
select pg_temp.once('job: ops-segments (every 3 h)', 'select public.ops_segments_calc()', 60000);
select pg_temp.once('job: ops-stats-nightly (first run, fills 30 days)', 'select public.ops_stats_nightly()', 60000);
select pg_temp.once('job: ops-stats-nightly (normal night)', 'select public.ops_stats_nightly()', 60000);
select pg_temp.once('job: ops-kpis-nightly', 'select public.ops_kpis_nightly()', 60000);
select pg_temp.once('job: prune-old (weekly)', 'select public.prune_old()', 60000);

insert into admins (email, name) values ('loadtest@pahun.in', 'Load test') on conflict do nothing;
insert into auth.users (id, email, email_confirmed_at) values ('eeeeeeee-0000-4000-8000-000000000001', 'loadtest@pahun.in', now()) on conflict do nothing;
\set staff '{"role":"authenticated","sub":"eeeeeeee-0000-4000-8000-000000000001","email":"loadtest@pahun.in","aal":"aal2"}'
\set patron '{"role":"authenticated","sub":"ffffffff-0000-4000-8000-000000000007"}'

-- Admin screens (as staff with the 2-step code; row rules on).
set role authenticated;
select pg_temp.t('admin: dashboard tiles', 'select public.ops_tiles()', 500, :'staff');
select pg_temp.t('admin: daily chart, 90 days', 'select * from public.ops_daily(90)', 500, :'staff');
select pg_temp.t('admin: monthly table', 'select public.ops_months()', 500, :'staff');
select pg_temp.t('admin: KPIs this month', 'select public.ops_kpis(date_trunc(''month'', now())::date)', 500, :'staff');
select pg_temp.t('admin: users, newest', 'select public.ops_users()', 500, :'staff');
select pg_temp.t('admin: users, spent most', 'select public.ops_users(p_sort => ''value'')', 500, :'staff');
select pg_temp.t('admin: users, most active days', 'select public.ops_users(p_sort => ''days'')', 500, :'staff');
select pg_temp.t('admin: users, recently active', 'select public.ops_users(p_sort => ''recent'')', 500, :'staff');
select pg_temp.t('admin: users, name A-Z', 'select public.ops_users(p_sort => ''name'')', 500, :'staff');
select pg_temp.t('admin: users, page 200', 'select public.ops_users(p_page => 199)', 500, :'staff');
select pg_temp.t('admin: users, inactive + ₹25,000+', 'select public.ops_users(p_status => ''inactive'', p_band => ''₹25,000+'')', 500, :'staff');
select pg_temp.t('admin: users, artisans, slowing', 'select public.ops_users(p_role => ''artisan'', p_status => ''slowing'')', 500, :'staff');
select pg_temp.t('search: users by name', 'select public.ops_users(p_q => ''meena iyer 4321'')', 100, :'staff');
select pg_temp.t('search: users by phone', 'select public.ops_users(p_q => ''900000012345'')', 100, :'staff');
select pg_temp.t('search: users, common word', 'select public.ops_users(p_q => ''sharma'')', 500, :'staff');
select pg_temp.t('admin: audience sizes', 'select public.ops_segment_sizes()', 500, :'staff');
select pg_temp.t('admin: agents', 'select public.ops_agents()', 500, :'staff');
select pg_temp.t('admin: partner approvals (open + newest 500)', 'select * from partners where status in (''pending'',''info'') order by created_at limit 2000', 500, :'staff');
select pg_temp.t('admin: orders (open + newest 500)', 'select * from orders where status in (''new'',''packed'',''shipped'') order by created_at limit 2000', 500, :'staff');
select pg_temp.t('admin: orders newest 500', 'select * from orders order by created_at desc limit 500', 500, :'staff');

-- A person's own lists (row rules on, as that person).
select pg_temp.t('own: profile', 'select * from profiles where id = auth.uid()', 200, :'patron');
select pg_temp.t('own: who I follow', 'select * from follows where patron_id = auth.uid() order by created_at desc limit 50', 200, :'patron');
select pg_temp.t('public: artisans, most followed', 'select * from artisans where visible order by followers desc, id limit 50', 200, :'patron');
select pg_temp.t('public: artisans by craft', 'select * from artisans where visible and craft = ''Dhokra'' order by followers desc limit 50', 200, :'patron');
select pg_temp.t('public: newest work', 'select * from works where status = ''live'' order by created_at desc limit 50', 200, :'patron');
select pg_temp.t('public: one artisan''s work', 'select * from works where artisan_id = ''ffffffff-0000-4000-8000-000000000032'' order by created_at desc limit 50', 200, :'patron');
reset role;
select set_config('request.jwt.claims', '', false);

-- Server-side reads used by the api function (service role).
select pg_temp.t('api: popular artisan''s followers, page 1', 'select patron_id, created_at from follows where artisan_id = ''ffffffff-0000-4000-8000-000000000032'' order by created_at desc limit 50', 200);
select pg_temp.t('api: my orders', 'select * from orders where patron_uid = ''ffffffff-0000-4000-8000-000000000007'' order by created_at desc limit 50', 200);
select pg_temp.t('api: artisan''s orders', 'select * from orders where artisan_uid = ''ffffffff-0000-4000-8000-000000000032'' order by created_at desc limit 50', 200);
select pg_temp.t('limit: take a daily slot', 'select public.take_daily_slot(''9000'', ''loadtest'', 1000000)', 100);

-- Notification queue: one batch of 500 for a campaign to everyone, and for 250,000 followers.
insert into push_jobs (kind, segment, title, body, created_by) values ('campaign', 'everyone', 'Load test', 'x', 'load-test');
insert into push_jobs (kind, artisan_id, title, body, created_by) values ('followers', 'ffffffff-0000-4000-8000-000000000032', 'Load test', 'x', 'load-test');
select pg_temp.t('queue: campaign batch of 500', format('select public.push_batch(%s, 500)', (select max(id) from push_jobs where kind = 'campaign')), 1000);
select pg_temp.t('queue: campaign batch, far into the list', format('update push_jobs set cursor = ''ffffffff-0000-4000-8000-0000000c0000'' where id = %1$s; select public.push_batch(%1$s, 500)', (select max(id) from push_jobs where kind = 'campaign')), 1000);
select pg_temp.t('queue: follower batch of 500 (250k followers)', format('select public.push_batch(%s, 500)', (select max(id) from push_jobs where kind = 'followers')), 1000);
select pg_temp.t('queue: claim next job', 'select * from public.push_job_claim(1)', 1000);
delete from push_jobs where created_by = 'load-test';
delete from usage_slots where kind = 'loadtest';
delete from auth.users where id = 'eeeeeeee-0000-4000-8000-000000000001';
delete from admins where email = 'loadtest@pahun.in';

select what, ms, mark, case when ms <= mark then 'pass' else 'SLOW' end as result from r order by ctid;
