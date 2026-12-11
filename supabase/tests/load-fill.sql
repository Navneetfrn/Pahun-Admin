-- 1 million pretend people for the load test (New app checklist > Load testing).
-- NEVER on the live project without the owner's go-ahead: raise the disk first, pick a quiet
-- hour, and remove everything afterwards with load-clean.sql. Every pretend row is marked:
-- auth emails end in @pretend.pahun.test, and their ids start with 'ffffffff'.
--   psql -v n=1000000 -f supabase/tests/load-fill.sql
\set ON_ERROR_STOP 1
\if :{?n} \else \set n 1000000 \endif
set statement_timeout = 0;
set synchronous_commit = off;

create function pg_temp.pid(i bigint) returns uuid language sql immutable as $$
  select ('ffffffff-0000-4000-8000-' || lpad(to_hex(i), 12, '0'))::uuid $$;

-- People (profiles and the admin's user list are filled by the sign-up triggers).
insert into auth.users (id, email, phone, created_at, raw_user_meta_data)
select pg_temp.pid(i),
       'p' || i || '@pretend.pahun.test', '9' || lpad(i::text, 11, '0'),
       now() - (random() * interval '400 days'),
       jsonb_build_object('role', case when i % 50 = 0 then 'artisan' else 'patron' end,
                          'name', (array['Asha','Ravi','Meena','Arjun','Priya','Kabir','Zoya','Dev','Isha','Rohan'])[1 + i % 10] || ' ' ||
                                  (array['Sharma','Devi','Khan','Patel','Iyer','Das','Singh','Rao','Bose','Nair'])[1 + (i / 10) % 10] || ' ' || i,
                          'ref', case when i % 40 = 0 then 'PAHA' || (i % 97) end)
from generate_series(1, :n) i;

update profiles p set city = (array['Delhi','Mumbai','Jaipur','Kolkata','Chennai','Pune','Patna','Bhuj',''])[1 + abs(hashtext(p.id::text)) % 9]
where p.id::text like 'ffffffff%';

-- Activity, spend and phones.
update app_users u set
  joined_at = p.created_at,
  last_active_at = case when random() < 0.85 then now() - random() * interval '90 days' end,
  active_days = (random() * 120)::int,
  spend = case when random() < 0.3 then round((random() * random() * 60000)::numeric) else 0 end,
  orders = case when random() < 0.3 then 1 + (random() * 6)::int else 0 end,
  push_opt_in = random() < 0.6
from profiles p where p.id::text = u.id and u.id like 'ffffffff%';

insert into app_activity (user_id, day)
select u.id, current_date - d
from app_users u cross join generate_series(0, 29) d
where u.id like 'ffffffff%' and random() < 0.1
on conflict do nothing;

insert into push_tokens (token, user_id, platform, updated_at)
select 'ExponentPushToken[pretend' || replace(u.id, '-', '') || ']', u.id, 'android', now()
from app_users u where u.id like 'ffffffff%' and u.push_opt_in;

-- Artisans (every 50th person): pages, work, and followers. Artisan 50 is very popular.
insert into artisans (id, slug, name, craft, state, visible, verified)
select p.id, 'pretend-' || substr(p.id::text, 25), p.name,
       (array['Madhubani','Dhokra','Blue pottery','Kalamkari','Pattachitra'])[1 + abs(hashtext(p.id::text)) % 5],
       (array['Bihar','Odisha','Rajasthan','Gujarat','West Bengal'])[1 + abs(hashtext(p.id::text)) % 5], true, true
from profiles p where p.id::text like 'ffffffff%' and p.role = 'artisan';

insert into works (artisan_id, title, price_inr)
select a.id, 'Pretend piece ' || g, 500 + (random() * 20000)::int
from artisans a cross join generate_series(1, 5) g where a.slug like 'pretend-%';

-- Followers: everyone follows about 5 artisans; a quarter of people also follow artisan #50.
-- The counter trigger is skipped here and the counts are set in one go afterwards.
alter table follows disable trigger follows_count;
insert into follows (patron_id, artisan_id)
select p.id, pg_temp.pid(50 * (1 + abs(hashtext(p.id::text || k)) % (:n / 50)))
from profiles p cross join generate_series(1, 5) k
where p.id::text like 'ffffffff%' and p.role = 'patron'
on conflict do nothing;
insert into follows (patron_id, artisan_id)
select p.id, pg_temp.pid(50)
from profiles p where p.id::text like 'ffffffff%' and p.role = 'patron' and abs(hashtext(p.id::text)) % 4 = 0
on conflict do nothing;
alter table follows enable trigger follows_count;
update artisans a set followers = (select count(*) from follows f where f.artisan_id = a.id) where a.slug like 'pretend-%';

-- Orders.
insert into orders (status, patron_uid, artisan_uid, amount, created_at, patron_name)
select (array['new','packed','shipped','delivered','paid_out','cancelled'])[1 + (random() * 5)::int],
       p.id, pg_temp.pid(50 * (1 + (random() * (:n / 50 - 1))::int)),
       500 + (random() * 20000)::int, now() - random() * interval '300 days', 'Pretend'
from profiles p where p.id::text like 'ffffffff%' and abs(hashtext(p.id::text || 'o')) % 2 = 0;

analyze;
select 'filled' as done,
  (select count(*) from app_users) as users, (select count(*) from app_activity) as activity,
  (select count(*) from follows) as follows, (select count(*) from orders) as orders,
  (select count(*) from push_tokens) as push_tokens, pg_size_pretty(pg_database_size(current_database())) as size;
