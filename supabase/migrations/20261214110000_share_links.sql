-- Personal share links: pahun.in/s/<code>. Each patron gets one short code per thing they share
-- (an artisan, a piece, a post), so a click on it can be counted for them on any app.
-- Clicks arrive through the `api` function (POST /go), which hashes the visitor's network
-- address and browser with a server secret: no IP address is stored. A visitor counts once per
-- link per day, the sharer's own clicks count for nothing, and a link earns points for at most
-- 200 visitors a day (anything above is kept but flagged for staff as a possible click farm).
-- Raw clicks older than 90 days are removed nightly. Safe to run again.

create table if not exists public.share_links (
  code text primary key check (code ~ '^[A-Za-z0-9]{8}$'),
  patron_id uuid not null references public.profiles (id) on delete cascade,
  target text not null check (target ~ '^(artisan|work|post|craft|class|mela):[A-Za-z0-9_-]{1,64}$'),
  owner_fp text check (char_length(owner_fp) <= 80),   -- the sharer's own visitor hash, to skip self-clicks
  clicks integer not null default 0,
  created_at timestamptz not null default now(),
  unique (patron_id, target)
);

create table if not exists public.link_clicks (
  code text not null references public.share_links (code) on delete cascade,
  visitor text not null check (char_length(visitor) <= 80),
  day date not null default current_date,
  counted boolean not null default false,
  at timestamptz not null default now(),
  primary key (code, day, visitor)
);
create index if not exists link_clicks_day on public.link_clicks (day);

-- The sharer's link for a target, made once and reused. Server only (the api function calls it
-- with the sharer's id and visitor hash).
create or replace function public.share_link_for(p_patron uuid, p_target text, p_fp text) returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  select code into c from share_links where patron_id = p_patron and target = p_target;
  if c is not null then
    if p_fp is not null then update share_links set owner_fp = p_fp where code = c and owner_fp is distinct from p_fp; end if;
    return c;
  end if;
  loop
    c := array_to_string(array(select substr('ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789', 1 + floor(random() * 57)::int, 1)
                               from generate_series(1, 8)), '');
    begin
      insert into share_links (code, patron_id, target, owner_fp) values (c, p_patron, p_target, p_fp);
      return c;
    exception when unique_violation then
      -- Same patron and target made in a parallel request: use that one. Otherwise a code clash: try again.
      select code into c from share_links where patron_id = p_patron and target = p_target;
      if c is not null then return c; end if;
    end;
  end loop;
end $$;
revoke all on function public.share_link_for(uuid, text, text) from public, anon, authenticated;
grant execute on function public.share_link_for(uuid, text, text) to service_role;

-- One visit to a share link. Returns the link's target, or null for an unknown code.
-- p_viewer: the signed-in person opening it, if any (the sharer opening their own link counts for nothing).
create or replace function public.share_link_click(p_code text, p_visitor text, p_viewer uuid default null) returns text
language plpgsql security definer set search_path = public as $$
declare l share_links; fresh boolean := false; today_n int;
begin
  select * into l from share_links where code = p_code;
  if not found then return null; end if;
  if p_visitor is null or p_visitor = l.owner_fp or p_viewer = l.patron_id then return l.target; end if;
  insert into link_clicks (code, visitor) values (p_code, p_visitor) on conflict do nothing returning true into fresh;
  if not coalesce(fresh, false) then return l.target; end if;
  select count(*) into today_n from link_clicks where code = p_code and day = current_date and counted;
  if today_n < 200 then
    update link_clicks set counted = true where code = p_code and day = current_date and visitor = p_visitor;
    update share_links set clicks = clicks + 1 where code = p_code;
    insert into patron_stats (patron_id, clicks) values (l.patron_id, 1)
    on conflict (patron_id) do update set clicks = patron_stats.clicks + 1, updated_at = now();
    perform award_points(l.patron_id, 'click', p_code || ':' || p_visitor || ':' || current_date);
    perform patron_relevel(l.patron_id);
  end if;
  return l.target;
end $$;
revoke all on function public.share_link_click(text, text, uuid) from public, anon, authenticated;
grant execute on function public.share_link_click(text, text, uuid) to service_role;

create index if not exists link_clicks_counted on public.link_clicks (code, day) where counted;

-- Links that went over 200 visitors in a day: a list for staff to look at.
create or replace view public.share_links_flagged with (security_invoker = true) as
  select c.code, l.patron_id, l.target, c.day, count(*) as visitors
  from link_clicks c join share_links l on l.code = c.code
  where c.day > current_date - 30
  group by c.code, l.patron_id, l.target, c.day
  having count(*) > 200;

alter table public.share_links enable row level security;
alter table public.link_clicks enable row level security;
drop policy if exists "own links" on public.share_links;
create policy "own links" on public.share_links for select to authenticated using (patron_id = (select auth.uid()));
drop policy if exists "ops staff" on public.share_links;
create policy "ops staff" on public.share_links for select to authenticated using ((select public.is_ops()));
drop policy if exists "ops staff" on public.link_clicks;
create policy "ops staff" on public.link_clicks for select to authenticated using ((select public.is_ops()));
revoke all on public.share_links, public.link_clicks, public.share_links_flagged from anon, authenticated;
grant select on public.share_links to authenticated;
grant select on public.link_clicks, public.share_links_flagged to authenticated;

-- Nightly: drop raw clicks after 90 days (the totals stay on share_links and patron_stats).
select cron.schedule('link-clicks-trim', '40 21 * * *', $$set statement_timeout = '55s'; delete from public.link_clicks where day < current_date - 90$$);  -- 03:10 IST
