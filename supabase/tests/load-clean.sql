-- Removes every pretend row made by load-fill.sql, then recounts. Run straight after the test.
\set ON_ERROR_STOP 1
set statement_timeout = 0;
delete from orders where patron_uid::text like 'ffffffff%' or artisan_uid::text like 'ffffffff%';
delete from push_tokens where user_id like 'ffffffff%';
delete from push_log where user_id like 'ffffffff%';
delete from app_activity where user_id like 'ffffffff%';
delete from auth.users where email like '%@pretend.pahun.test';   -- profiles, artisans, works, follows go with them
delete from app_users where id like 'ffffffff%';
delete from push_jobs where created_by = 'load-test';
vacuum full analyze;
select public.ops_stats_tick();
select public.ops_segments_calc();
select (select count(*) from app_users where id like 'ffffffff%') as pretend_left, (select count(*) from app_users) as users;
