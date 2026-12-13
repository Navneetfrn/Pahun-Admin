-- Patron titles: 25 levels in 5 tiers (Explorer to Custodian), earned with Heritage points.
-- Design: "Patron levels and points system" (project doc). Patrons only ever see their title
-- and one gentle nudge; points, rules and caps stay on the server.
--
-- How points are written:
--   * Only the database awards points (award_points, security definer). The app cannot insert,
--     update or read the ledger; it reads its own title through my_title().
--   * Every award has a key (patron, kind, ref) that is unique, so a repeat is ignored.
--   * Each kind has a daily cap (point_rules.daily_cap), checked under a per-patron lock.
--   * patron_stats keeps one row per patron with the running total and the counts that gated
--     levels need, so showing a title never adds up history.
-- Busy table at 1M patrons: point_events (tens of rows per active patron per day at most,
-- because of the caps). Indexed for the two ways it is read: the unique key and today's count.
-- Safe to run again.

/* ---------- the 25 titles ---------- */
create table if not exists public.patron_levels (
  level smallint primary key check (level between 1 and 25),
  title text not null check (char_length(title) <= 40),
  tier text not null check (char_length(tier) <= 20),
  min_points integer not null check (min_points >= 0),
  need_follows integer not null default 0,     -- artisans followed now
  need_clicks integer not null default 0,      -- unique clicks on the patron's share links
  need_verified integer not null default 0,    -- artisans they brought in, verified by staff
  need_first_sales integer not null default 0  -- of those, artisans who made a first sale
);
insert into public.patron_levels (level, title, tier, min_points, need_follows, need_clicks, need_verified, need_first_sales) values
  (1, 'Curious Explorer', 'Explorer', 0, 0, 0, 0, 0),
  (2, 'Craft Admirer', 'Explorer', 50, 0, 0, 0, 0),
  (3, 'Apprentice Collector', 'Explorer', 150, 3, 0, 0, 0),
  (4, 'Storyteller', 'Explorer', 300, 0, 0, 0, 0),
  (5, 'Friend of Artisans', 'Explorer', 500, 0, 0, 0, 0),
  (6, 'Connoisseur', 'Connoisseur', 800, 0, 0, 0, 0),
  (7, 'Keeper of Looms', 'Connoisseur', 1200, 0, 0, 0, 0),
  (8, 'Keeper of Kilns', 'Connoisseur', 1700, 0, 0, 0, 0),
  (9, 'Colour Alchemist', 'Connoisseur', 2400, 0, 0, 0, 0),
  (10, 'Master Connoisseur', 'Connoisseur', 3200, 10, 25, 0, 0),
  (11, 'Guild Member', 'Champion', 4200, 0, 0, 0, 0),
  (12, 'Bazaar Herald', 'Champion', 5500, 0, 0, 0, 0),
  (13, 'Craft Champion', 'Champion', 7000, 0, 0, 0, 0),
  (14, 'Artisan Ally', 'Champion', 9000, 0, 0, 1, 0),
  (15, 'Guild Patron', 'Champion', 11500, 0, 0, 0, 0),
  (16, 'Tradition Bearer', 'Guardian', 14500, 0, 0, 0, 0),
  (17, 'Archivist', 'Guardian', 18000, 0, 0, 0, 0),
  (18, 'Archaeologist', 'Guardian', 22500, 0, 0, 0, 0),
  (19, 'Heritage Champion', 'Guardian', 28000, 0, 0, 0, 0),
  (20, 'Heritage Guardian', 'Guardian', 35000, 0, 0, 3, 0),
  (21, 'Curator', 'Custodian', 44000, 0, 0, 0, 0),
  (22, 'Master Curator', 'Custodian', 55000, 0, 0, 0, 0),
  (23, 'Custodian of Crafts', 'Custodian', 70000, 0, 0, 5, 1),
  (24, 'Grand Custodian', 'Custodian', 90000, 0, 0, 0, 0),
  (25, 'Heritage Laureate', 'Custodian', 120000, 0, 0, 10, 0)
on conflict (level) do nothing;

/* ---------- what each action is worth (staff can change values here) ---------- */
create table if not exists public.point_rules (
  kind text primary key check (kind ~ '^[a-z_]{2,30}$'),
  points integer not null,
  daily_cap integer,           -- awards of this kind per patron per day; null = no cap
  about text not null default ''
);
insert into public.point_rules (kind, points, daily_cap, about) values
  ('follow', 10, 10, 'Follow an artisan (once per artisan, ever)'),
  ('follow_undo', -10, null, 'Unfollowed within 7 days: the follow points go back'),
  ('share', 5, 10, 'Share an artisan, post or product (one per item per day)'),
  ('click', 2, 100, 'Unique visitor opened the patron''s share link'),
  ('signup', 50, 10, 'Friend signed up from the patron''s link'),
  ('purchase', 100, null, 'Order paid from the patron''s link, not returned after 7 days'),
  ('watch', 3, 20, 'Watched an artisan video (once per video)'),
  ('lesson', 15, 5, 'Finished a Learn lesson (once per lesson)'),
  ('event', 50, 2, 'Checked in at a mela or city meet'),
  ('money', 1, null, 'Per Rs 10 contributed; capped at 5,000 a month in award_money'),
  ('invite_signup', 100, null, 'An artisan the patron invited signed up'),
  ('artisan_verified', 400, null, 'That artisan was verified by staff'),
  ('artisan_first_sale', 500, null, 'That artisan made a first sale'),
  ('streak', 50, 1, 'Seven days in a row with a counted action'),
  ('thanks_received', 25, null, 'Thank-you note from an artisan (once per artisan per month)'),
  ('support_message', 20, 3, 'Words of support published on an artisan''s page')
on conflict (kind) do nothing;

/* ---------- the ledger ---------- */
create table if not exists public.point_events (
  id bigint generated always as identity primary key,
  patron_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null references public.point_rules (kind),
  ref text not null check (char_length(ref) between 1 and 120),
  points integer not null,
  day date not null default current_date,
  created_at timestamptz not null default now(),
  unique (patron_id, kind, ref)
);
create index if not exists point_events_today on public.point_events (patron_id, kind, day);
create index if not exists point_events_recent on public.point_events (created_at desc);

/* ---------- one row per patron: total and the counts gated titles need ---------- */
create table if not exists public.patron_stats (
  patron_id uuid primary key references public.profiles (id) on delete cascade,
  points integer not null default 0,
  level smallint not null default 1 references public.patron_levels (level),
  follows integer not null default 0,
  clicks integer not null default 0,
  verified integer not null default 0,
  first_sales integer not null default 0,
  level_up_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists patron_stats_level on public.patron_stats (level desc, points desc);

-- The highest title a patron qualifies for: enough points, and every gated title on the way
-- met (a gate can't be skipped by points alone).
create or replace function public.patron_level_for(s public.patron_stats) returns smallint
language sql stable set search_path = public as $$
  select coalesce(max(l.level), 1)::smallint from patron_levels l
  where l.min_points <= s.points
    and l.level < coalesce((
      select min(g.level) from patron_levels g
      where g.need_follows > s.follows or g.need_clicks > s.clicks
         or g.need_verified > s.verified or g.need_first_sales > s.first_sales
    ), 99)
$$;
revoke all on function public.patron_level_for(public.patron_stats) from public, anon, authenticated;

-- Recomputes a patron's title after their stats change. Records when they last went up.
create or replace function public.patron_relevel(p_patron uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s patron_stats; lv smallint;
begin
  select * into s from patron_stats where patron_id = p_patron;
  if not found then return; end if;
  lv := patron_level_for(s);
  if lv is distinct from s.level then
    update patron_stats set level = lv, level_up_at = case when lv > s.level then now() else level_up_at end,
      updated_at = now() where patron_id = p_patron;
  end if;
end $$;
revoke all on function public.patron_relevel(uuid) from public, anon, authenticated;

-- Awards one event. Returns the points given (0 when it was a repeat, over the cap, or the
-- person isn't a patron). p_points overrides the rule's value (money, reversals).
create or replace function public.award_points(p_patron uuid, p_kind text, p_ref text, p_points integer default null)
returns integer language plpgsql security definer set search_path = public as $$
declare r point_rules; pts integer; got integer;
begin
  if p_patron is null or coalesce(p_ref, '') = '' then return 0; end if;
  select * into r from point_rules where kind = p_kind;
  if not found then return 0; end if;
  if not exists (select 1 from profiles where id = p_patron and role = 'patron') then return 0; end if;
  -- One patron at a time, so two taps at once can't both slip under the cap.
  perform pg_advisory_xact_lock(hashtextextended('points:' || p_patron::text, 0));
  if r.daily_cap is not null and
     (select count(*) from point_events where patron_id = p_patron and kind = p_kind and day = current_date) >= r.daily_cap then
    return 0;
  end if;
  pts := coalesce(p_points, r.points);
  insert into point_events (patron_id, kind, ref, points) values (p_patron, p_kind, left(p_ref, 120), pts)
  on conflict (patron_id, kind, ref) do nothing
  returning points into got;
  if got is null then return 0; end if;
  insert into patron_stats (patron_id, points) values (p_patron, greatest(got, 0))
  on conflict (patron_id) do update set points = greatest(patron_stats.points + got, 0), updated_at = now();
  perform patron_relevel(p_patron);
  return got;
end $$;
revoke all on function public.award_points(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.award_points(uuid, text, text, integer) to service_role;

/* ---------- following: points once per artisan, taken back if unfollowed within 7 days ---------- */
create or replace function public.follows_points() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if exists (select 1 from profiles where id = new.patron_id and role = 'patron') then
      insert into patron_stats (patron_id, follows) values (new.patron_id, 1)
      on conflict (patron_id) do update set follows = patron_stats.follows + 1, updated_at = now();
      perform award_points(new.patron_id, 'follow', new.artisan_id::text);
      perform patron_relevel(new.patron_id);
    end if;
  else
    update patron_stats set follows = greatest(follows - 1, 0), updated_at = now() where patron_id = old.patron_id;
    if found then
      if old.created_at > now() - interval '7 days'
         and exists (select 1 from point_events where patron_id = old.patron_id and kind = 'follow' and ref = old.artisan_id::text and points > 0) then
        perform award_points(old.patron_id, 'follow_undo', old.artisan_id::text);
      end if;
      perform patron_relevel(old.patron_id);
    end if;
  end if;
  return null;
end $$;
revoke all on function public.follows_points() from public, anon, authenticated;
drop trigger if exists follows_points on public.follows;
create trigger follows_points after insert or delete on public.follows for each row execute function public.follows_points();

/* ---------- what the app may call ---------- */
-- A share sheet that completed. One award per item per day; 10 a day.
-- p_target: 'artisan:<uuid>', 'work:<uuid>', 'post:<id>' or 'craft:<slug>'.
create or replace function public.record_share(p_target text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_target !~ '^(artisan|work|post|craft|class|mela):[A-Za-z0-9_-]{1,64}$' then return; end if;
  perform award_points(auth.uid(), 'share', p_target || '@' || current_date);
end $$;
revoke all on function public.record_share(text) from public, anon;
grant execute on function public.record_share(text) to authenticated;

-- A video watched most of the way (the app calls it at 80%). Once per video; 20 a day.
create or replace function public.record_watch(p_video text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or p_video !~ '^[A-Za-z0-9_:.-]{3,80}$' then return; end if;
  perform award_points(auth.uid(), 'watch', p_video);
end $$;
revoke all on function public.record_watch(text) from public, anon;
grant execute on function public.record_watch(text) to authenticated;

-- The patron's title, tier and one nudge toward the next title. No points are returned:
-- patrons see a title, not a score.
--   nudge.action: 'explore' (with state), 'share', 'learn', 'bring' or null.
create or replace function public.my_title() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); s patron_stats; cur patron_levels; nxt patron_levels; gap int; st text; pick int;
begin
  if me is null then return null; end if;
  select * into s from patron_stats where patron_id = me;
  if not found then s.patron_id := me; s.points := 0; s.level := 1; s.follows := 0; s.clicks := 0; s.verified := 0; s.first_sales := 0; end if;
  select * into cur from patron_levels where level = s.level;
  select * into nxt from patron_levels where level = s.level + 1;
  if nxt.level is null then
    return jsonb_build_object('level', cur.level, 'title', cur.title, 'tier', cur.tier, 'next', null,
      'nudge', jsonb_build_object('text', 'You are a Heritage Laureate. Thank you for keeping India''s crafts alive.', 'action', null));
  end if;

  -- A gate first: it is the only thing that will move them.
  if nxt.need_follows > s.follows then
    return jsonb_build_object('level', cur.level, 'title', cur.title, 'tier', cur.tier, 'next', nxt.title, 'nudge', jsonb_build_object(
      'text', format('Follow %s more %s to become %s.', nxt.need_follows - s.follows,
                     case when nxt.need_follows - s.follows = 1 then 'artisan' else 'artisans' end, nxt.title),
      'action', 'explore'));
  elsif nxt.need_clicks > s.clicks and s.points >= nxt.min_points then
    return jsonb_build_object('level', cur.level, 'title', cur.title, 'tier', cur.tier, 'next', nxt.title, 'nudge', jsonb_build_object(
      'text', format('Share an artisan''s story with friends. When %s more of them open it, you become %s.', nxt.need_clicks - s.clicks, nxt.title),
      'action', 'share'));
  elsif nxt.need_verified > s.verified and s.points >= nxt.min_points then
    return jsonb_build_object('level', cur.level, 'title', cur.title, 'tier', cur.tier, 'next', nxt.title, 'nudge', jsonb_build_object(
      'text', format('Know an artisan who isn''t on Pahun yet? Bring them in and become %s.', nxt.title),
      'action', 'bring'));
  elsif nxt.need_first_sales > s.first_sales and s.points >= nxt.min_points then
    return jsonb_build_object('level', cur.level, 'title', cur.title, 'tier', cur.tier, 'next', nxt.title, 'nudge', jsonb_build_object(
      'text', format('Help an artisan you brought to Pahun make a first sale, and become %s.', nxt.title),
      'action', 'share'));
  end if;

  gap := nxt.min_points - s.points;
  if gap <= 5 then
    return jsonb_build_object('level', cur.level, 'title', cur.title, 'tier', cur.tier, 'next', nxt.title, 'nudge', jsonb_build_object(
      'text', format('Share one more artisan story to become %s.', nxt.title), 'action', 'share'));
  end if;

  -- Otherwise a different small step each day, so the card stays fresh.
  pick := (extract(doy from current_date)::int + s.level) % 4;
  if pick = 0 then
    -- A state with artisans on Pahun that they don't follow anyone from yet.
    select a.state into st from artisans a
    where a.visible and a.state is not null
      and not exists (select 1 from follows f join artisans b on b.id = f.artisan_id where f.patron_id = me and b.state = a.state)
    group by a.state order by sum(a.followers) asc, a.state limit 1;
    if st is not null then
      return jsonb_build_object('level', cur.level, 'title', cur.title, 'tier', cur.tier, 'next', nxt.title, 'nudge', jsonb_build_object(
        'text', format('Follow an artisan from %s and you''re closer to becoming %s.', st, nxt.title), 'action', 'explore', 'state', st));
    end if;
  elsif pick = 1 then
    return jsonb_build_object('level', cur.level, 'title', cur.title, 'tier', cur.tier, 'next', nxt.title, 'nudge', jsonb_build_object(
      'text', format('Watch an artisan at work in Learn, one step closer to %s.', nxt.title), 'action', 'learn'));
  elsif pick = 2 and s.level >= 6 then
    return jsonb_build_object('level', cur.level, 'title', cur.title, 'tier', cur.tier, 'next', nxt.title, 'nudge', jsonb_build_object(
      'text', 'Know an artisan who isn''t on Pahun yet? Bringing them in counts more than anything else.', 'action', 'bring'));
  end if;
  return jsonb_build_object('level', cur.level, 'title', cur.title, 'tier', cur.tier, 'next', nxt.title, 'nudge', jsonb_build_object(
    'text', format('Share an artisan''s story today to move toward %s.', nxt.title), 'action', 'share'));
end $$;
revoke all on function public.my_title() from public, anon;
grant execute on function public.my_title() to authenticated;

/* ---------- row rules and rights ---------- */
alter table public.patron_levels enable row level security;
alter table public.point_rules enable row level security;
alter table public.point_events enable row level security;
alter table public.patron_stats enable row level security;
drop policy if exists "anyone reads titles" on public.patron_levels;
create policy "anyone reads titles" on public.patron_levels for select to anon, authenticated using (true);
drop policy if exists "ops staff" on public.point_rules;
create policy "ops staff" on public.point_rules for all to authenticated using ((select public.is_ops())) with check ((select public.is_ops()));
drop policy if exists "ops staff" on public.point_events;
create policy "ops staff" on public.point_events for select to authenticated using ((select public.is_ops()));
drop policy if exists "ops staff" on public.patron_stats;
create policy "ops staff" on public.patron_stats for select to authenticated using ((select public.is_ops()));

revoke all on public.patron_levels, public.point_rules, public.point_events, public.patron_stats from anon, authenticated;
grant select (level, title, tier) on public.patron_levels to anon, authenticated;
grant select, update (points, daily_cap) on public.point_rules to authenticated;
grant select on public.point_events, public.patron_stats to authenticated;

drop trigger if exists audit on public.point_rules;
create trigger audit after insert or update or delete on public.point_rules
  for each row execute function public.audit_row();
