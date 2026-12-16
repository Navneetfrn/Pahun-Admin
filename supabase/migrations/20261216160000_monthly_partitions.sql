-- Monthly partitions for the fast-growing log tables (progress board 169).
-- At a million people these get tens of millions of rows. Split by month, a query for "last day"
-- reads one small piece, and old months are dropped whole instead of deleted row by row.
--
--   audit_log     staff changes, kept for good       by at
--   app_errors    app error reports, 90 days         by at
--   push_log      who got a notification, 30 days    by at
--   usage_slots   daily limits, 2 days               by at
--   link_clicks   share link visitors                by day
--   app_activity  one row per person per active day  by day
--
-- Each table is rebuilt once as a partitioned table with the same columns, rows, row rules,
-- rights and indexes. Safe to run twice: a table that is already partitioned is skipped.

/** Makes sure the month partitions exist from p_from up to three months ahead, plus a catch-all. */
create or replace function public.ensure_month_partitions(p_table text, p_from date default current_date)
returns void language plpgsql security definer set search_path = public as $$
declare m date := date_trunc('month', least(p_from, current_date))::date;
begin
  execute format('create table if not exists public.%I partition of public.%I default', p_table || '_default', p_table);
  execute format('alter table public.%I enable row level security', p_table || '_default');
  while m <= (date_trunc('month', current_date) + interval '3 months')::date loop
    if to_regclass(format('public.%I', p_table || '_' || to_char(m, 'YYYY_MM'))) is null then
      execute format('create table public.%I partition of public.%I for values from (%L) to (%L)',
        p_table || '_' || to_char(m, 'YYYY_MM'), p_table, m, (m + interval '1 month')::date);
      -- Partitions answer only through the parent table's row rules.
      execute format('alter table public.%I enable row level security', p_table || '_' || to_char(m, 'YYYY_MM'));
    end if;
    m := (m + interval '1 month')::date;
  end loop;
end $$;
revoke all on function public.ensure_month_partitions(text, date) from public, anon, authenticated;

/** Drops month partitions that ended more than p_keep months ago. */
create or replace function public.drop_old_partitions(p_table text, p_keep int)
returns void language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in
    select c.relname from pg_inherits i join pg_class c on c.oid = i.inhrelid
    where i.inhparent = format('public.%I', p_table)::regclass and c.relname ~ '_\d{4}_\d{2}$'
      and to_date(right(c.relname, 7), 'YYYY_MM') < (date_trunc('month', current_date) - make_interval(months => p_keep))::date
  loop
    execute format('drop table public.%I', r.relname);
  end loop;
end $$;
revoke all on function public.drop_old_partitions(text, int) from public, anon, authenticated;

/** Rebuilds one plain table as a monthly partitioned table, keeping rows, rules, rights and indexes. */
create or replace function public.make_monthly(p_table text, p_col text, p_pk text)
returns void language plpgsql set search_path = public as $$
declare
  old_name text := p_table || '_unsplit';
  r record;
  seq text;
  first_day date;
begin
  if (select relkind from pg_class where oid = format('public.%I', p_table)::regclass) = 'p' then return; end if;

  execute format('alter table public.%I rename to %I', p_table, old_name);
  -- Index and key names move aside so the new table can use them.
  for r in select indexrelid::regclass::text as idx from pg_index where indrelid = format('public.%I', old_name)::regclass loop
    execute format('alter index %s rename to %I', r.idx, left(replace(r.idx, 'public.', ''), 50) || '_unsplit');
  end loop;

  execute format('create table public.%I (like public.%I including defaults including constraints including identity) partition by range (%I)',
    p_table, old_name, p_col);
  execute format('alter table public.%I add primary key (%s)', p_table, p_pk);

  -- Foreign keys (to people, links) come across as they were.
  for r in select conname, pg_get_constraintdef(oid) as def from pg_constraint
           where conrelid = format('public.%I', old_name)::regclass and contype = 'f' loop
    execute format('alter table public.%I add constraint %I %s', p_table, r.conname, r.def);
  end loop;

  execute format('select min(%I)::date from public.%I', p_col, old_name) into first_day;
  perform public.ensure_month_partitions(p_table, coalesce(first_day, current_date));
  execute format('insert into public.%I overriding system value select * from public.%I', p_table, old_name);

  -- Same rights as before: clear what the schema default gave, then copy the old list.
  execute format('revoke all on public.%I from public, anon, authenticated, service_role', p_table);
  for r in select coalesce(g.rolname, 'public') as who, a.privilege_type as priv
           from pg_class c, aclexplode(c.relacl) a left join pg_roles g on g.oid = a.grantee
           where c.oid = format('public.%I', old_name)::regclass and a.grantee <> c.relowner loop
    execute format('grant %s on public.%I to %s', r.priv, p_table, case when r.who = 'public' then 'public' else quote_ident(r.who) end);
  end loop;

  -- Same row rules.
  execute format('alter table public.%I enable row level security', p_table);
  for r in select * from pg_policies where schemaname = 'public' and tablename = old_name loop
    execute format('create policy %I on public.%I as %s for %s to %s%s%s', r.policyname, p_table, r.permissive, r.cmd,
      array_to_string(r.roles, ', '),
      case when r.qual is not null then ' using (' || r.qual || ')' else '' end,
      case when r.with_check is not null then ' with check (' || r.with_check || ')' else '' end);
  end loop;

  -- Same indexes (each one is built on every partition).
  for r in select replace(pg_get_indexdef(i.indexrelid), format('ON public.%I ', old_name), format('ON public.%I ', p_table)) as def,
                  c.relname as name
           from pg_index i join pg_class c on c.oid = i.indexrelid
           where i.indrelid = format('public.%I', old_name)::regclass and not i.indisprimary loop
    execute regexp_replace(r.def, 'INDEX \S+ ON', format('INDEX %I ON', replace(r.name, '_unsplit', '')));
  end loop;

  -- The id counter carries on from the highest id so far.
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = p_table and column_name = 'id') then
    seq := pg_get_serial_sequence(format('public.%I', p_table), 'id');
  end if;
  if seq is not null then
    execute format('select setval(%L, coalesce((select max(id) from public.%I), 0) + 1, false)', seq, p_table);
  end if;

  execute format('drop table public.%I cascade', old_name);
  -- The new id counter takes the old name, with the old counter's rights.
  if seq is not null and seq <> format('public.%I', p_table || '_id_seq') then
    execute format('alter sequence %s rename to %I', seq, p_table || '_id_seq');
    execute format('grant usage, select on sequence public.%I to authenticated, service_role', p_table || '_id_seq');
  end if;
end $$;
revoke all on function public.make_monthly(text, text, text) from public, anon, authenticated;

select public.make_monthly('audit_log', 'at', 'id, at');
select public.make_monthly('app_errors', 'at', 'id, at');
select public.make_monthly('push_log', 'at', 'user_id, at');
select public.make_monthly('usage_slots', 'at', 'id, at');
select public.make_monthly('link_clicks', 'day', 'code, day, visitor');
select public.make_monthly('app_activity', 'day', 'user_id, day');

-- The flagged-links view read link_clicks; it is made again on the new table.
create or replace view public.share_links_flagged with (security_invoker = true) as
  select c.code, l.patron_id, l.target, c.day, count(*) as visitors
  from link_clicks c join share_links l on l.code = c.code
  where c.day > current_date - 30
  group by c.code, l.patron_id, l.target, c.day
  having count(*) > 200;
revoke all on public.share_links_flagged from anon, authenticated;

/* ---------- monthly upkeep (pg_cron): next months made ahead, old months dropped whole ---------- */
create or replace function public.partition_upkeep() returns void
language plpgsql security definer set search_path = public as $$
declare t text;
begin
  foreach t in array array['audit_log', 'app_errors', 'push_log', 'usage_slots', 'link_clicks', 'app_activity'] loop
    perform public.ensure_month_partitions(t);
  end loop;
  -- Kept: audit log for good; app activity for the yearly numbers; link clicks 2 months (flags look back 30 days).
  perform public.drop_old_partitions('usage_slots', 1);
  perform public.drop_old_partitions('push_log', 2);
  perform public.drop_old_partitions('app_errors', 4);
  perform public.drop_old_partitions('link_clicks', 2);
end $$;
revoke all on function public.partition_upkeep() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'partition-upkeep') then perform cron.unschedule('partition-upkeep'); end if;
end $$;
select cron.schedule('partition-upkeep', '0 20 25 * *', $$select public.partition_upkeep()$$);  -- 25th of each month, 01:30 IST
