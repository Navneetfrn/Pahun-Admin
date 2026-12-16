-- Report and block (Google Play's rule for apps where people reach each other).
--
-- Block: one person stops another reaching them. A patron who blocks an artisan gets no more
-- thank-you notes from them; an artisan who blocks a patron gets no more requests or words of
-- support from them, and that patron leaves their followers list. Either side can unblock.
-- Report: anyone signed in can report an artisan page, a work, words of support, a thank-you
-- note, a request or a person. Staff see open reports in the admin panel (Patron titles >
-- Reports) and are emailed when one waits more than a day.
-- Both are written only by the `api` function (service role); people read only their own blocks.

create table if not exists public.blocks (
  blocker uuid not null references public.profiles (id) on delete cascade,
  blocked uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
create index if not exists blocks_blocked on public.blocks (blocked, blocker);

alter table public.blocks enable row level security;
drop policy if exists "own blocks" on public.blocks;
create policy "own blocks" on public.blocks for select to authenticated using (blocker = (select auth.uid()));
drop policy if exists "ops staff" on public.blocks;
create policy "ops staff" on public.blocks for select to authenticated using ((select public.is_ops()));
grant select on public.blocks to authenticated;

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  reporter uuid references public.profiles (id) on delete set null,
  kind text not null check (kind in ('artisan', 'work', 'support', 'thanks', 'ask', 'user')),
  target_id text not null check (char_length(target_id) between 1 and 80),
  target_user uuid references public.profiles (id) on delete set null,
  reason text not null check (reason in ('spam', 'abuse', 'inappropriate', 'fake', 'other')),
  note text not null default '' check (char_length(note) <= 500),
  status text not null default 'open' check (status in ('open', 'acted', 'dismissed')),
  handled_by text,
  handled_at timestamptz,
  unique (reporter, kind, target_id)
);
create index if not exists reports_open on public.reports (status, created_at desc);
create index if not exists reports_target_user on public.reports (target_user) where target_user is not null;

alter table public.reports enable row level security;
drop policy if exists "ops staff" on public.reports;
create policy "ops staff" on public.reports for all to authenticated
  using ((select public.is_ops())) with check ((select public.is_ops()));
grant select, update on public.reports to authenticated;

drop trigger if exists audit on public.reports;
create trigger audit after update or delete on public.reports
  for each row execute function public.audit_row();

-- Thank-you notes from an artisan the patron blocked don't show.
create or replace function public.my_thanks() returns jsonb
language sql stable security definer set search_path = public as $$
  with t as (
    select t.* from thank_notes t
    where t.patron_id = auth.uid()
      and not exists (select 1 from blocks b where b.blocker = auth.uid() and b.blocked = t.artisan_id))
  select jsonb_build_object(
    'notes', (select count(*) from t),
    'artisans', (select count(distinct artisan_id) from t),
    'latest', coalesce((select jsonb_agg(x order by x.at desc) from (
      select t.id, a.name as artisan, a.id as "artisanId", a.slug, a.avatar, t.note, t.created_at as at
      from t join artisans a on a.id = t.artisan_id
      order by t.created_at desc limit 50) x), '[]'::jsonb))
$$;
revoke all on function public.my_thanks() from public, anon;
grant execute on function public.my_thanks() to authenticated;
