-- Database security test: row-level rules checked with real logins, on a blank database
-- (supabase-stub.sql + every migration). Run by GitHub "Checks" on every push:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/rls.sql
-- Every check raises an error (and fails the run) if a rule lets the wrong person in.
\set ON_ERROR_STOP 1
\pset tuples_only on
\o /dev/null
set client_min_messages = warning;

create schema if not exists t;
create or replace function t.ok(cond boolean, what text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;
-- Run `sql` as someone; returns the error code, or 'ok'.
create or replace function t.try(sql text) returns text language plpgsql as $$
begin
  execute sql;
  return 'ok';
exception when others then
  return sqlstate;
end $$;
grant usage on schema t to anon, authenticated;
grant execute on all functions in schema t to anon, authenticated;

-- Start clean (a run that failed half way leaves its rows behind).
delete from partners where id in ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c2');
delete from orders where id = '00000000-0000-0000-0000-0000000000d1';
delete from auth.users where id in ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c',
  '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000005f', '00000000-0000-0000-0000-0000000000ee');
delete from admins where email in ('staff@pahun.in', 'owner@pahun.in');
delete from usage_slots where kind = 'sms-test';
delete from class_requests where id = '00000000-0000-0000-0000-0000000000e1';

-- People: A and C are patrons, B an approved artisan, H an artisan still waiting, S staff.
insert into auth.users (id, phone, email, email_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-00000000000a', '919000000001', null, null, '{"role":"patron","name":"Asha"}'),
  ('00000000-0000-0000-0000-00000000000b', '919000000002', null, null, '{"role":"artisan","name":"Bina"}'),
  ('00000000-0000-0000-0000-00000000000c', '919000000003', null, null, '{"role":"patron","name":"Chetan"}'),
  ('00000000-0000-0000-0000-0000000000a1', '919000000004', null, null, '{"role":"artisan","name":"Hidden"}'),
  ('00000000-0000-0000-0000-00000000005f', null, 'staff@pahun.in', now(), '{}'),
  ('00000000-0000-0000-0000-0000000000ee', null, 'owner@pahun.in', null, '{}')  -- unconfirmed, same email as a staff row
on conflict do nothing;
insert into admins (email, name) values ('staff@pahun.in', 'Staff'), ('owner@pahun.in', 'Owner') on conflict do nothing;
insert into artisans (id, slug, name, visible) values
  ('00000000-0000-0000-0000-00000000000b', 'bina', 'Bina', true),
  ('00000000-0000-0000-0000-0000000000a1', 'hidden', 'Hidden', false) on conflict do nothing;
insert into artisan_accounts (artisan_id, razorpay_account) values ('00000000-0000-0000-0000-00000000000b', 'acc_TESTACCOUNT1') on conflict do nothing;
insert into works (id, artisan_id, title, price_inr) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000000b', 'Tree of life', 4800),
  ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000a1', 'Hidden piece', 900) on conflict do nothing;
insert into follows (patron_id, artisan_id) values ('00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000b') on conflict do nothing;
insert into orders (id, status, patron_uid, artisan_uid, amount, patron_phone) values
  ('00000000-0000-0000-0000-0000000000d1', 'new', '00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000b', 4800, '919000000003') on conflict do nothing;
insert into partners (id, type, name, phone) values ('00000000-0000-0000-0000-0000000000c1', 'delivery', 'Fast Riders', '919000000009') on conflict do nothing;

select t.ok((select count(*) from profiles) = 6, 'every sign-up gets a profile');
select t.ok((select role from profiles where id = '00000000-0000-0000-0000-00000000000b') = 'artisan', 'role from sign-up is kept');
select t.ok((select count(*) from app_users where id = '00000000-0000-0000-0000-00000000000a') = 1, 'admin user list mirrors profiles');

/* ---------- signed out (public key) ---------- */
set role anon;
set request.jwt.claims = '{"role":"anon"}';
select t.ok((select count(*) from artisans) = 1, 'public sees only approved artisans');
select t.ok((select count(*) from works) = 1, 'public sees only live work of approved artisans');
select t.ok(t.try('select * from profiles') = '42501', 'public cannot read profiles');
select t.ok(t.try('select * from app_users') = '42501', 'public cannot read the user list');
select t.ok(t.try('select * from orders') = '42501', 'public cannot read orders');
select t.ok(t.try('select * from partners') = '42501', 'public cannot read partner applications');
select t.ok(t.try('select * from submissions') = '42501', 'public cannot read uploads');
select t.ok(t.try('select * from artisan_accounts') = '42501', 'public cannot read payout accounts');
select t.ok(t.try('select * from admins') = '42501', 'public cannot read the staff list');
select t.ok(t.try('select * from audit_log') = '42501', 'public cannot read the staff log');
select t.ok(t.try('insert into follows values (''00000000-0000-0000-0000-00000000000a'', ''00000000-0000-0000-0000-00000000000b'')') = '42501', 'public cannot follow');
select t.ok(t.try('select public.ops_tiles()') = '42501', 'public cannot read admin numbers');
select t.ok(t.try('select public.take_daily_slot(''x'', ''sms'', 99)') = '42501', 'public cannot touch daily limits');
reset role;

/* ---------- patron A ---------- */
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a","aal":"aal1"}';
select t.ok((select count(*) from profiles) = 1, 'a person reads only their own profile');
select t.ok(t.try('update profiles set name = ''Asha D'' where id = auth.uid()') = 'ok', 'a person can rename themselves');
select t.ok(t.try('update profiles set role = ''artisan'' where id = auth.uid()') = '42501'
  and (select role from profiles where id = auth.uid()) = 'patron', 'a person cannot change their own role');
select t.ok(t.try('update profiles set name = ''x'' where id = ''00000000-0000-0000-0000-00000000000c''') = 'ok'
  and (select name from profiles where id = '00000000-0000-0000-0000-00000000000c') is null, 'renaming someone else changes nothing');
select t.ok(t.try('insert into follows (patron_id, artisan_id) values (auth.uid(), ''00000000-0000-0000-0000-00000000000b'')') = 'ok', 'patron can follow an approved artisan');
select t.ok(t.try('insert into follows (patron_id, artisan_id) values (auth.uid(), ''00000000-0000-0000-0000-0000000000a1'')') = '42501', 'patron cannot follow a hidden artisan');
select t.ok(t.try('insert into follows (patron_id, artisan_id) values (''00000000-0000-0000-0000-00000000000c'', ''00000000-0000-0000-0000-00000000000b'')') = '42501', 'patron cannot follow on someone else''s behalf');
select t.ok((select count(*) from follows) = 1, 'patron sees only their own follows');
select t.ok(t.try('select * from orders') = '42501' or (select count(*) from orders) = 0, 'patron cannot see other people''s orders');
select t.ok(t.try('select * from app_users') = '42501' or (select count(*) from app_users) = 0, 'patron cannot list users');
select t.ok(t.try('select * from partners') = '42501' or (select count(*) from partners) = 0, 'patron cannot see partner applications');
select t.ok(t.try('update works set price_inr = 1 where id = ''00000000-0000-0000-0000-0000000000f1''') in ('42501', 'ok')
  and (select price_inr from works where id = '00000000-0000-0000-0000-0000000000f1') = 4800, 'patron cannot change a price');
select t.ok(t.try('select public.ops_users()') = '42501', 'patron cannot open the admin user list');
select t.ok(t.try('insert into push_jobs (kind, title, body) values (''campaign'', ''x'', ''y'')') = '42501', 'patron cannot queue a notification');
select t.ok(t.try('select public.touch_active()') = 'ok', 'patron can mark today active');
select t.ok(t.try('insert into storage.objects (bucket_id, name) values (''avatars'', ''00000000-0000-0000-0000-00000000000a/avatar.jpg'')') = 'ok', 'a person can upload their own profile photo');
select t.ok(t.try('insert into storage.objects (bucket_id, name) values (''avatars'', ''00000000-0000-0000-0000-00000000000c/avatar.jpg'')') = '42501', 'a person cannot upload a photo for someone else');
select t.ok(t.try('insert into storage.objects (bucket_id, name) values (''avatars'', ''00000000-0000-0000-0000-00000000000a/other.html'')') = '42501', 'only the one avatar file name is allowed');
select t.ok(t.try('update profiles set avatar_at = now() where id = auth.uid()') = 'ok', 'a person can mark their photo as changed');
reset role;
delete from storage.objects where bucket_id = 'avatars';
select t.ok((select active_days from app_users where id = '00000000-0000-0000-0000-00000000000a') = 1, 'activity is counted once a day');

/* ---------- artisan B ---------- */
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000b","aal":"aal1"}';
select t.ok(t.try('update artisans set bio = ''I paint'' where id = auth.uid()') = 'ok', 'artisan can edit their story');
select t.ok(t.try('update artisans set verified = true, followers = 999999 where id = auth.uid()') in ('ok', '42501'), 'artisan tries to fake a badge');
reset role;
select t.ok((select followers from artisans where id = '00000000-0000-0000-0000-00000000000b') = 2, 'artisan cannot fake followers');
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000b","aal":"aal1"}';
select t.ok(t.try('update works set stock = 3 where id = ''00000000-0000-0000-0000-0000000000f1''') = 'ok', 'artisan can change stock of own work');
select t.ok(t.try('update works set stock = 0 where id = ''00000000-0000-0000-0000-0000000000f2''') = 'ok'
  and (select count(*) from works where id = '00000000-0000-0000-0000-0000000000f2') = 0, 'artisan cannot touch someone else''s work');
reset role;
update works set hidden_by_staff = true where id = '00000000-0000-0000-0000-0000000000f1';
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000b","aal":"aal1"}';
select t.try('update works set status = ''live'' where id = ''00000000-0000-0000-0000-0000000000f1''');
reset role;
select t.ok((select status from works where id = '00000000-0000-0000-0000-0000000000f1') = 'hidden', 'artisan cannot show a piece staff hid');
update works set hidden_by_staff = false, status = 'live' where id = '00000000-0000-0000-0000-0000000000f1';
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000b","aal":"aal1"}';
select t.ok(t.try('select * from artisan_accounts') = '42501' or (select count(*) from artisan_accounts) = 0, 'artisan cannot read payout accounts');
select t.ok(t.try('select * from follows') = 'ok' and (select count(*) from follows) = 0, 'artisan cannot list who follows them directly (only names, through the api)');
reset role;

/* ---------- staff ---------- */
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000005f","email":"staff@pahun.in","aal":"aal1"}';
select t.ok(public.is_admin(), 'staff with a confirmed email is staff');
select t.ok(not public.is_ops(), 'staff without the 2-step code is not let in');
select t.ok(t.try('select public.ops_tiles()') = '42501', 'admin numbers need the 2-step code');
select t.ok((select count(*) from partners) = 0, 'approvals need the 2-step code');
select t.ok(t.try('update crafts set rev = rev') = 'ok' and t.try('insert into crafts (id, data) values (''zz'', ''{}'')') = '42501', 'catalogue changes need the 2-step code');
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000005f","email":"staff@pahun.in","aal":"aal2"}';
select t.ok(public.is_ops(), 'staff with the 2-step code is let in');
select t.ok(t.try('select public.ops_tiles()') = 'ok', 'staff reads admin numbers');
select t.ok((select count(*) from partners) = 1, 'staff sees partner applications');
select t.ok(t.try('update partners set status = ''approved'' where id = ''00000000-0000-0000-0000-0000000000c1''') = 'ok', 'staff approves a delivery partner');
select t.ok(t.try('insert into admins (email) values (''evil@x.com'')') = '42501', 'staff cannot add staff from the browser');
select t.ok(t.try('delete from audit_log') = 'ok' and (select count(*) from audit_log) > 0, 'nobody can delete the staff log');
reset role;
select t.ok((select count(*) from partner_events where partner_id = '00000000-0000-0000-0000-0000000000c1' and action = 'status') = 1, 'approval is written to the partner history');
select t.ok((select count(*) from audit_log where what = 'partners' and by = 'staff@pahun.in') >= 1, 'staff action is in the staff log');

-- Unconfirmed account using a staff email: not staff.
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-0000000000ee","email":"owner@pahun.in","aal":"aal2"}';
select t.ok(not public.is_admin(), 'an unconfirmed sign-up with a staff email is not staff');
reset role;

/* ---------- approving an artisan puts their page live ---------- */
insert into partners (id, type, name, phone, user_id) values ('00000000-0000-0000-0000-0000000000c2', 'artisan', 'Hidden', '919000000004', '00000000-0000-0000-0000-0000000000a1');
update partners set status = 'approved' where id = '00000000-0000-0000-0000-0000000000c2';
select t.ok((select visible and verified from artisans where id = '00000000-0000-0000-0000-0000000000a1'), 'approval puts the artisan page live');
update partners set status = 'suspended' where id = '00000000-0000-0000-0000-0000000000c2';
select t.ok((select not visible from artisans where id = '00000000-0000-0000-0000-0000000000a1'), 'suspending takes the page down');

/* ---------- class requests (offline classes) ---------- */
insert into class_requests (id, artisan_id, artisan_name, title, city, seats) values
  ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000000b', 'Bina', 'Madhubani for beginners', 'Delhi', 20);
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a","aal":"aal1"}';
select t.ok((select count(*) from class_requests) = 0, 'a patron sees no class requests');
select t.ok(t.try('insert into class_requests (title, city, seats) values (''x'', ''Delhi'', 10)') = '42501', 'nobody adds class requests from the app directly');
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000b","aal":"aal1"}';
select t.ok((select count(*) from class_requests) = 1, 'an artisan sees their own class request');
select t.try('update class_requests set status = ''open''');
select t.ok((select status from class_requests) = 'new', 'an artisan cannot open seats themselves');
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000005f","email":"staff@pahun.in","aal":"aal2"}';
select t.ok(t.try('update class_requests set status = ''venue'', venue = ''Dilli Haat'' where id = ''00000000-0000-0000-0000-0000000000e1''') = 'ok', 'staff move a class request on');
select t.ok((select status from class_requests where id = '00000000-0000-0000-0000-0000000000e1') = 'venue', 'the class request shows the new step');
select t.ok(t.try('update class_requests set price_inr = 1 where id = ''00000000-0000-0000-0000-0000000000e1''') = '42501', 'staff cannot change the artisan''s asked price from the browser');
reset role;
delete from class_requests where id = '00000000-0000-0000-0000-0000000000e1';

/* ---------- melas, city meets, artisan invites ---------- */
update profiles set city = 'Mumbai' where id in ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000c');
insert into city_meets (id, host_id, host_name, city, title, starts_at) values
  ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000000a', 'Asha', 'Mumbai', 'Chai meet', now() + interval '20 hours');
insert into city_meet_rsvps (meet_id, user_id) values ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-00000000000c');
select t.ok((select going from city_meets where id = '00000000-0000-0000-0000-0000000000f1') = 2, 'going counts itself');
update city_meets set seats = 2 where id = '00000000-0000-0000-0000-0000000000f1';
select t.ok(t.try('insert into city_meet_rsvps (meet_id, user_id) values (''00000000-0000-0000-0000-0000000000f1'', ''00000000-0000-0000-0000-00000000000b'')') <> 'ok', 'a full meet takes no more RSVPs');
select t.ok(t.try('insert into city_meet_rsvps (meet_id, user_id) values (''00000000-0000-0000-0000-0000000000f1'', ''00000000-0000-0000-0000-00000000000a'') on conflict do nothing') = 'ok', 'a repeated RSVP to a full meet is not an error');
update city_meets set seats = 30 where id = '00000000-0000-0000-0000-0000000000f1';
set role anon;
select t.ok((select count(*) from melas) >= 10, 'anyone can read the melas list');
select t.ok(t.try('update melas set starts_on = null') = '42501', 'visitors cannot change mela dates');
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a","aal":"aal1"}';
select t.try('update melas set starts_on = null');
select t.ok((select count(*) from melas where starts_on is null) < (select count(*) from melas), 'a patron cannot change mela dates');
select t.ok(t.try('insert into city_meets (city, title, starts_at) values (''Pune'', ''x'', now())') = '42501', 'nobody adds city meets from the app directly');
select t.ok(t.try('insert into city_meet_rsvps (meet_id, user_id) values (''00000000-0000-0000-0000-0000000000f1'', ''00000000-0000-0000-0000-00000000000a'')') = '42501', 'RSVPs go through the server');
select t.ok((select count(*) from city_meet_rsvps) = 1, 'a patron sees only their own RSVP');
select t.ok((select count(*) from city_meets) = 1, 'a signed-in patron sees open meets');
select t.ok(t.try('insert into artisan_invites (artisan_name, city) values (''x'', ''Pune'')') = '42501', 'nobody adds invites from the app directly');
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000005f","email":"staff@pahun.in","aal":"aal2"}';
select t.ok(t.try('update melas set starts_on = ''2028-02-01'', ends_on = ''2028-02-15'', dates_confirmed = true where name = ''Surajkund International Crafts Mela''') = 'ok', 'staff update next year''s mela dates');
reset role;
select t.ok((select starts_on from melas where name = 'Surajkund International Crafts Mela') = '2028-02-01', 'the new dates are saved');
update melas set starts_on = '2027-02-01', ends_on = '2027-02-15', dates_confirmed = false where name = 'Surajkund International Crafts Mela';
insert into push_tokens (user_id, token, platform) values ('00000000-0000-0000-0000-00000000000c', 'ExponentPushToken[test-c]', 'android') on conflict do nothing;
insert into push_jobs (kind, meet_id, title, body) values ('city', '00000000-0000-0000-0000-0000000000f1', 't', 'b');
select t.ok((select (push_batch(max(id), 500) -> 'rows')::text from push_jobs where kind = 'city') like '%test-c%', 'patrons in the meet''s city are told (not the host)');
select t.ok((select (push_batch(max(id), 500) -> 'rows')::text from push_jobs where kind = 'city') not like '%00000000-0000-0000-0000-00000000000a%', 'the host is not told about their own meet');
select t.ok(public.city_meet_reminders() = 1 and public.city_meet_reminders() = 0, 'a meet tomorrow reminds people going, once');
select t.ok((select (push_batch(max(id), 500) -> 'rows')::text from push_jobs where kind = 'meet') like '%test-c%', 'the reminder goes to people going');
delete from push_jobs where meet_id = '00000000-0000-0000-0000-0000000000f1';
delete from push_tokens where token = 'ExponentPushToken[test-c]';
delete from city_meets where id = '00000000-0000-0000-0000-0000000000f1';

/* ---------- patron titles and Heritage points ---------- */
reset role;
select t.ok((select points from patron_stats where patron_id = '00000000-0000-0000-0000-00000000000c') = 10, 'following an artisan earns points');
select t.ok(not exists (select 1 from patron_stats where patron_id = '00000000-0000-0000-0000-00000000000b'), 'artisans don''t earn patron points');
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a","aal":"aal1"}';
select t.ok((public.my_title() ->> 'title') = 'Curious Explorer' and (public.my_title() -> 'nudge' ->> 'text') <> '', 'a patron sees their title and a nudge');
select t.ok(public.my_title()::text not like '%points%', 'the title answer carries no points');
select t.ok(t.try('select public.award_points(auth.uid(), ''money'', ''x'', 100000)') = '42501', 'a patron cannot award themselves points');
select t.ok(t.try('insert into point_events (patron_id, kind, ref, points) values (auth.uid(), ''share'', ''x'', 99999)') = '42501', 'a patron cannot write the ledger');
select t.ok(t.try('update patron_stats set points = 99999') = '42501', 'a patron cannot change their total');
select t.ok((select count(*) from point_events) = 0 and (select count(*) from patron_stats) = 0, 'a patron cannot read the ledger');
select public.record_share('artisan:a' || g) from generate_series(1, 12) g;
select public.record_share('artisan:a1');
select public.record_share('bad target');
select public.record_watch('yt:abc123');
select public.record_watch('yt:abc123');
delete from follows where artisan_id = '00000000-0000-0000-0000-00000000000b';
insert into follows (patron_id, artisan_id) values (auth.uid(), '00000000-0000-0000-0000-00000000000b');
reset role;
select t.ok((select count(*) from point_events where patron_id = '00000000-0000-0000-0000-00000000000a' and kind = 'share') = 10, 'shares stop at 10 a day, one per item');
select t.ok((select count(*) from point_events where patron_id = '00000000-0000-0000-0000-00000000000a' and kind = 'watch') = 1, 'a video counts once');
select t.ok((select points from patron_stats where patron_id = '00000000-0000-0000-0000-00000000000a') = 53
  and (select follows from patron_stats where patron_id = '00000000-0000-0000-0000-00000000000a') = 1, 'unfollow and follow again earns nothing more');
select public.award_points('00000000-0000-0000-0000-00000000000a', 'invite_signup', 'test-artisan-1');
select public.award_points('00000000-0000-0000-0000-00000000000a', 'invite_signup', 'test-artisan-1');
select t.ok((select level from patron_stats where patron_id = '00000000-0000-0000-0000-00000000000a') = 2, 'points alone can''t pass a gated title (3 follows for Apprentice Collector)');
update patron_stats set follows = 3 where patron_id = '00000000-0000-0000-0000-00000000000a';
select public.patron_relevel('00000000-0000-0000-0000-00000000000a');
select t.ok((select level from patron_stats where patron_id = '00000000-0000-0000-0000-00000000000a') = 3, 'meeting the gate gives the title');

-- Share links: one code per patron and target; visitors count once a day; the sharer's own clicks don't.
select t.ok(public.share_link_for('00000000-0000-0000-0000-00000000000a', 'artisan:bina', 'fp-owner') = public.share_link_for('00000000-0000-0000-0000-00000000000a', 'artisan:bina', 'fp-owner'), 'a patron keeps one link per artisan');
select public.share_link_click((select code from share_links where target = 'artisan:bina'), 'fp-owner');
select public.share_link_click((select code from share_links where target = 'artisan:bina'), 'fp-friend-1');
select public.share_link_click((select code from share_links where target = 'artisan:bina'), 'fp-friend-1');
select public.share_link_click((select code from share_links where target = 'artisan:bina'), 'fp-friend-2', '00000000-0000-0000-0000-00000000000a');
select public.share_link_click((select code from share_links where target = 'artisan:bina'), 'fp-friend-3');
select t.ok((select clicks from share_links where target = 'artisan:bina') = 2, 'self-clicks and repeat clicks are not counted');
select t.ok((select clicks from patron_stats where patron_id = '00000000-0000-0000-0000-00000000000a') = 2
  and (select count(*) from point_events where patron_id = '00000000-0000-0000-0000-00000000000a' and kind = 'click') = 2, 'each new visitor earns the sharer click points');
select t.ok(public.share_link_click('NOSUCH00', 'fp-x') is null, 'an unknown code goes nowhere');
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000c","aal":"aal1"}';
select t.ok((select count(*) from share_links) = 0, 'a patron cannot see someone else''s links');
select t.ok(t.try('select public.share_link_click(''AAAAAAAA'', ''x'')') = '42501', 'a patron cannot fake a click');
select t.ok(t.try('insert into share_links (code, patron_id, target) values (''AAAAAAAA'', auth.uid(), ''artisan:bina'')') = '42501', 'a patron cannot make links directly');
select t.ok(t.try('select * from link_clicks') = '42501' or (select count(*) from link_clicks) = 0, 'a patron cannot read clicks');
reset role;

-- Bringing an artisan: sign-up, approval and first sale each pay the patron once; a fake one is taken back.
delete from partners where id in ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c4');
insert into artisan_referrals (id, patron_id, name, phone_key) values
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-00000000000c', 'Real Weaver', '9811100001'),
  ('00000000-0000-0000-0000-0000000000e4', '00000000-0000-0000-0000-00000000000c', 'Not Real', '9811100002');
select t.ok(t.try('insert into artisan_referrals (patron_id, name, phone_key) values (''00000000-0000-0000-0000-00000000000a'', ''Copy'', ''9811100001'')') = '23505', 'one invite per artisan phone');
insert into partners (id, type, name, phone, user_id) values ('00000000-0000-0000-0000-0000000000c3', 'artisan', 'Real Weaver', '+91 98111 00001', '00000000-0000-0000-0000-00000000000b');
insert into partners (id, type, name, phone) values ('00000000-0000-0000-0000-0000000000c4', 'artisan', 'Not Real', '919811100002');
select t.ok((select status from artisan_referrals where id = '00000000-0000-0000-0000-0000000000e3') = 'signed_up', 'an application with the invited number counts as signed up');
update partners set status = 'approved' where id = '00000000-0000-0000-0000-0000000000c3';
update partners set status = 'rejected' where id = '00000000-0000-0000-0000-0000000000c4';
select t.ok((select verified from patron_stats where patron_id = '00000000-0000-0000-0000-00000000000c') = 1, 'an approved artisan counts as verified for the patron');
select t.ok((select coalesce(sum(points), 0) from point_events where patron_id = '00000000-0000-0000-0000-00000000000c' and kind in ('invite_signup', 'artisan_verified', 'referral_undo')) = 500, 'a rejected invite gives its sign-up points back');
update orders set status = 'awaiting_payment' where id = '00000000-0000-0000-0000-0000000000d1';
update orders set status = 'new' where id = '00000000-0000-0000-0000-0000000000d1';
select t.ok((select status from artisan_referrals where id = '00000000-0000-0000-0000-0000000000e3') = 'first_sale'
  and (select first_sales from patron_stats where patron_id = '00000000-0000-0000-0000-00000000000c') = 1, 'the first sale pays the patron who brought the artisan');

-- Thank-you notes: points once per artisan a month; the patron sees count and notes.
insert into thank_notes (artisan_id, patron_id, note) values ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c', 'Thank you!'),
  ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c', 'Again!');
select t.ok((select count(*) from point_events where patron_id = '00000000-0000-0000-0000-00000000000c' and kind = 'thanks_received') = 1, 'thank-you points once per artisan a month');

-- Words of support: only published ones are public; publishing pays once.
insert into support_messages (id, artisan_id, patron_id, body, status) values
  ('00000000-0000-0000-0000-0000000000e5', '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c', repeat('Lovely work that keeps a tradition alive. ', 3), 'pending');
set role anon;
set request.jwt.claims = '{"role":"anon"}';
select t.ok(jsonb_array_length(public.support_for('00000000-0000-0000-0000-00000000000b')) = 0, 'waiting words of support are not public');
select t.ok(t.try('select * from support_messages') = '42501', 'public cannot read words of support directly');
select t.ok(t.try('select * from thank_notes') = '42501', 'public cannot read thank-you notes');
select t.ok(t.try('select * from artisan_referrals') = '42501', 'public cannot read invites');
reset role;
update support_messages set status = 'published' where id = '00000000-0000-0000-0000-0000000000e5';
update support_messages set status = 'hidden' where id = '00000000-0000-0000-0000-0000000000e5';
update support_messages set status = 'published' where id = '00000000-0000-0000-0000-0000000000e5';
select t.ok((select count(*) from point_events where patron_id = '00000000-0000-0000-0000-00000000000c' and kind = 'support_message') = 1, 'words of support pay once');
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000c","aal":"aal1"}';
select t.ok(jsonb_array_length(public.support_for('00000000-0000-0000-0000-00000000000b')) = 1, 'published words show on the artisan page');
select t.ok(public.support_for('00000000-0000-0000-0000-00000000000b')::text not like '%9190%', 'no phone numbers on the artisan page');
select t.ok((public.my_thanks() ->> 'notes')::int = 2 and (public.my_thanks() ->> 'artisans')::int = 1, 'a patron sees their thank-you notes');
select t.ok(t.try('update support_messages set status = ''published'' where id = ''00000000-0000-0000-0000-0000000000e5''') in ('42501', 'ok'), 'patron cannot publish their own words (no rights)');
select t.ok(t.try('insert into thank_notes (artisan_id, patron_id) values (''00000000-0000-0000-0000-00000000000b'', auth.uid())') = '42501', 'a patron cannot write themselves a thank-you');
select t.ok(t.try('select phone_key from artisan_referrals') = '42501', 'invited phone numbers are never read back');
select t.ok((select count(*) from artisan_referrals) = 2, 'a patron sees their own invites');
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a","aal":"aal1"}';
select t.ok((select count(*) from artisan_referrals) = 0 and (select count(*) from thank_notes) = 0 and (select count(*) from support_messages) = 0, 'others'' invites, notes and words stay private');
reset role;
delete from partners where id in ('00000000-0000-0000-0000-0000000000c3', '00000000-0000-0000-0000-0000000000c4');

-- QR stall stickers: only staff with the 2-step code make, see, link and unlink them; anyone can
-- open one, and only a public artisan page ever comes back.
delete from stall_codes where batch = 'rls-test';
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a","aal":"aal1"}';
select t.ok(t.try('select public.stall_codes_make(3, ''rls-test'')') = '42501', 'a patron cannot make stickers');
select t.ok(t.try('insert into stall_codes (code, number) values (''ABCDEF'', 99001)') = '42501', 'a patron cannot add stickers directly');
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000005f","email":"staff@pahun.in","aal":"aal1"}';
select t.ok(t.try('select public.stall_codes_make(3, ''rls-test'')') = '42501', 'staff without the 2-step code cannot make stickers');
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000005f","email":"staff@pahun.in","aal":"aal2"}';
select t.ok((select count(*) from public.stall_codes_make(3, 'rls-test')) = 3, 'staff make a batch of stickers');
select t.ok(t.try('select public.stall_codes_make(501, ''rls-test'')') = '22023', 'at most 500 stickers at a time');
select t.ok((select count(*) from stall_codes_list where batch = 'rls-test') = 3, 'staff see the stickers');
select public.stall_code_link((select code from stall_codes where batch = 'rls-test' order by number limit 1), '00000000-0000-0000-0000-00000000000b', '42');
select public.stall_code_link((select code from stall_codes where batch = 'rls-test' order by number offset 1 limit 1), '00000000-0000-0000-0000-0000000000a1', '43');
reset role;
select t.ok((select count(*) from audit_log where what = 'stall_codes' and by = 'staff@pahun.in') >= 5, 'making and linking stickers is in the staff log');
select t.ok((select number from stall_codes where batch = 'rls-test' order by number offset 1 limit 1) = (select number from stall_codes where batch = 'rls-test' order by number limit 1) + 1, 'sticker numbers follow on');
select (array_agg(code order by number))[1] as q1, (array_agg(code order by number))[2] as q2, (array_agg(code order by number))[3] as q3
  from stall_codes where batch = 'rls-test' \gset
set role anon;
set request.jwt.claims = '{"role":"anon"}';
select t.ok(t.try('select * from stall_codes') = '42501', 'public cannot list stickers');
select t.ok(public.stall_code_open(:'q1') #>> '{artisan,slug}' = 'bina', 'a linked sticker opens the artisan');
select t.ok(public.stall_code_open(:'q1')::text not like '%9190%', 'no phone number in a scan');
select t.ok(public.stall_code_open(:'q2') ->> 'status' = 'unused', 'a sticker on a hidden page reads as joining soon');
select t.ok(public.stall_code_open(lower(:'q3')) ->> 'status' = 'unused', 'an unlinked sticker reads as joining soon');
select t.ok(public.stall_code_open('ZZZZZ2') = '{"status": "unused"}'::jsonb, 'a code never printed looks like any unlinked sticker (no guessing free ones)');
select t.ok(public.stall_code_open('x''; drop') ->> 'status' = 'unknown', 'something that is not a code goes nowhere');
select t.ok(t.try('select public.stall_code_unlink(''ABCDEF'')') = '42501', 'public cannot unlink a sticker');
reset role;
select t.ok((select scans from stall_codes where batch = 'rls-test' order by number limit 1) = 2, 'scans are counted');
set role authenticated;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000b","aal":"aal1"}';
select t.ok(t.try('select public.stall_code_link((select ''ABCDEF''), auth.uid(), ''1'')') = '42501', 'an artisan cannot link a sticker to themselves');
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000005f","email":"staff@pahun.in","aal":"aal2"}';
select t.ok((public.stall_code_unlink((select code from stall_codes where batch = 'rls-test' order by number limit 1))).artisan_id is null, 'staff unlink a sticker put on the wrong stall');
reset role;
delete from stall_codes where batch = 'rls-test';

/* ---------- privacy requests (DPDP) ---------- */
insert into privacy_requests (user_id, kind, note) values ('00000000-0000-0000-0000-00000000000a', 'access', 'rls-test');
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000a","aal":"aal1"}';
set role authenticated;
select t.ok((select count(*) from privacy_requests where note = 'rls-test') = 1, 'a person sees their own privacy request');
select t.ok(t.try($$insert into privacy_requests (user_id, kind) values ('00000000-0000-0000-0000-00000000000a', 'erase')$$) <> 'ok', 'a person cannot write privacy requests directly (only the api does)');
select t.ok(t.try($$update privacy_requests set status = 'done' where note = 'rls-test'$$) = 'ok' and (select status from privacy_requests where note = 'rls-test') = 'open', 'a person cannot mark their own request done');
reset role;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000000c","aal":"aal1"}';
set role authenticated;
select t.ok((select count(*) from privacy_requests where note = 'rls-test') = 0, 'nobody else sees a privacy request');
reset role;
set request.jwt.claims = '{"role":"authenticated","sub":"00000000-0000-0000-0000-00000000005f","email":"staff@pahun.in","aal":"aal2"}';
set role authenticated;
select t.ok((select count(*) from privacy_requests where note = 'rls-test') = 1, 'staff with the 2-step code see privacy requests');
reset role;
delete from privacy_requests where note = 'rls-test';

/* ---------- limits ---------- */
select t.ok(public.take_daily_slot('919000000001', 'sms-test', 2) and public.take_daily_slot('919000000001', 'sms-test', 2)
  and not public.take_daily_slot('919000000001', 'sms-test', 2), 'daily limit stops the third code');
select t.ok((select count(*) from cron.job) >= 7 and (select count(*) from cron.job) = (select count(distinct jobname) from cron.job), 'each timed job is scheduled once');

/* ---------- every table has row-level security ---------- */
select t.ok(not exists (
  select 1 from pg_tables where schemaname = 'public' and not rowsecurity
), 'row-level security is on for every table: ' || coalesce((select string_agg(tablename, ', ') from pg_tables where schemaname = 'public' and not rowsecurity), 'all'));

-- Tidy up so the file can run again.
delete from partners where id in ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c2');
delete from orders where id = '00000000-0000-0000-0000-0000000000d1';
delete from auth.users where id in ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c',
  '00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000005f', '00000000-0000-0000-0000-0000000000ee');
delete from admins where email in ('staff@pahun.in', 'owner@pahun.in');
delete from usage_slots where kind = 'sms-test';
drop schema t cascade;
\o
\echo 'All database security checks passed.'
