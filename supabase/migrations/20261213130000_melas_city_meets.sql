-- Melas, city meets and artisan invites (app: Melas tab).
--
-- melas: the list of craft fairs across India. Most come back every year, so the list keeps
--   them after they end; a staff member looks up next year's dates and types them in the admin
--   panel (Melas page). Everyone can read visible rows; only staff change them.
-- city_meets: meets organised by patrons themselves in their city. Created only through the
--   api function (it checks the caller and takes a daily slot), which also tells patrons in
--   that city. A pass may be free or a share of the cost (for example of an artisan's travel).
-- city_meet_rsvps: who is going. Written by the api function; people read their own.
-- artisan_invites: a patron asks a named artisan to come to their city and says which costs
--   they will cover. Staff talk to the artisan and arrange the visit.
-- Reminders: once an hour, meets starting in the next 24 hours queue one push to everyone going.

/* ---------- melas ---------- */
create table if not exists public.melas (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  place text not null default '' check (char_length(place) <= 80),
  state text not null default '' check (char_length(state) <= 40),
  recurs text not null default 'yearly' check (recurs in ('yearly', 'once')),
  usual_month smallint check (usual_month between 1 and 12),
  starts_on date,
  ends_on date,
  dates_confirmed boolean not null default false,
  about text not null default '' check (char_length(about) <= 300),
  link text not null default '' check (link = '' or (link ~ '^https://' and char_length(link) <= 300)),
  image text not null default '' check (char_length(image) <= 300),
  pahun_artisans integer not null default 0 check (pahun_artisans between 0 and 5000),
  visible boolean not null default true,
  updated_by text,
  updated_at timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);
create unique index if not exists melas_name on public.melas (lower(name));
create index if not exists melas_dates on public.melas (starts_on) where visible;

alter table public.melas enable row level security;
drop policy if exists "anyone reads visible" on public.melas;
create policy "anyone reads visible" on public.melas for select to anon, authenticated using (visible);
drop policy if exists "ops staff" on public.melas;
create policy "ops staff" on public.melas for all to authenticated
  using ((select public.is_ops())) with check ((select public.is_ops()));
revoke all on public.melas from anon, authenticated;
grant select on public.melas to anon, authenticated;
grant insert, update, delete on public.melas to authenticated;  -- the policy above lets only staff through

drop trigger if exists audit on public.melas;
create trigger audit after insert or update or delete on public.melas
  for each row execute function public.audit_row();

-- Craft fairs that come back every year. Dates are the usual ones and stay "expected" until a
-- staff member confirms them from the organiser.
insert into public.melas (name, place, state, usual_month, starts_on, ends_on, about, image, pahun_artisans) values
  ('Surajkund International Crafts Mela', 'Faridabad', 'Haryana', 2, '2027-02-01', '2027-02-15', 'India''s biggest crafts fair, with a partner state and country each year.', 'mela_hero', 38),
  ('Shilpgram Utsav', 'Udaipur', 'Rajasthan', 12, '2026-12-21', '2026-12-30', 'Ten days of crafts and folk music in the craft village at Udaipur.', 'm1', 18),
  ('Dilli Haat Crafts Bazaar', 'Delhi', 'Delhi', 12, '2026-12-01', '2026-12-20', 'Fortnight stalls by master craftspeople, open all year round.', 'm2', 12),
  ('Kala Ghoda Arts Festival', 'Mumbai', 'Maharashtra', 2, null, null, 'Nine days of art, crafts and talks in Mumbai''s art district.', 'm3', 0),
  ('Taj Mahotsav', 'Agra', 'Uttar Pradesh', 2, '2027-02-18', '2027-02-27', 'Crafts, food and music at Shilpgram near the Taj Mahal.', 'm1', 0),
  ('Hornbill Festival', 'Kisama', 'Nagaland', 12, '2027-12-01', '2027-12-10', 'Crafts of the Naga tribes at the Heritage Village.', 'm2', 0),
  ('Rann Utsav', 'Dhordo, Kutch', 'Gujarat', 11, null, null, 'Kutch embroidery, Ajrakh and Rogan in the tent city on the white desert.', 'm3', 0),
  ('Pushkar Fair', 'Pushkar', 'Rajasthan', 11, null, null, 'The Kartik fair, with leather, textiles and silver from across Rajasthan.', 'm1', 24),
  ('India International Trade Fair', 'Delhi', 'Delhi', 11, '2027-11-14', '2027-11-27', 'State pavilions at Bharat Mandapam, each with its own crafts.', 'm2', 0),
  ('Bali Jatra', 'Cuttack', 'Odisha', 11, null, null, 'Odisha''s great fair on the Mahanadi, with Pattachitra and silver filigree.', 'm3', 0),
  ('Lucknow Mahotsav', 'Lucknow', 'Uttar Pradesh', 11, null, null, 'Chikankari, zardozi and Awadhi food.', 'm1', 0),
  ('Hampi Utsav', 'Hampi', 'Karnataka', 1, null, null, 'Karnataka''s festival among the ruins, with crafts stalls.', 'm2', 0),
  ('Dastkar Nature Bazaar', 'Delhi', 'Delhi', 10, null, null, 'Crafts groups from every state, at the Kisan Haat in Andheria Modh.', 'm3', 0),
  ('Kullu Dussehra', 'Kullu', 'Himachal Pradesh', 10, null, null, 'A week-long fair with Kullu shawls and woollens.', 'm1', 0)
on conflict do nothing;

/* ---------- city meets ---------- */
create table if not exists public.city_meets (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  host_id uuid references public.profiles (id) on delete set null,
  host_name text not null default '' check (char_length(host_name) <= 80),
  city text not null check (char_length(city) between 1 and 40),
  title text not null check (char_length(title) between 1 and 60),
  venue text not null default '' check (char_length(venue) <= 120),
  starts_at timestamptz not null,
  pass_inr integer not null default 0 check (pass_inr between 0 and 5000),
  seats integer not null default 30 check (seats between 2 and 500),
  artisan_id uuid references public.artisans (id) on delete set null,
  artisan_name text not null default '' check (char_length(artisan_name) <= 80),
  about text not null default '' check (char_length(about) <= 500),
  going integer not null default 0,
  status text not null default 'open' check (status in ('open', 'cancelled', 'done')),
  reminded boolean not null default false
);
create index if not exists city_meets_city on public.city_meets (lower(city), starts_at) where status = 'open';
create index if not exists city_meets_soon on public.city_meets (starts_at) where status = 'open' and not reminded;
create index if not exists city_meets_host on public.city_meets (host_id, created_at desc);

alter table public.city_meets enable row level security;
drop policy if exists "signed in read open" on public.city_meets;
create policy "signed in read open" on public.city_meets for select to authenticated using (status <> 'cancelled');
drop policy if exists "ops staff" on public.city_meets;
create policy "ops staff" on public.city_meets for all to authenticated
  using ((select public.is_ops())) with check ((select public.is_ops()));
revoke all on public.city_meets from anon, authenticated;
grant select on public.city_meets to authenticated;
grant update (status, venue) on public.city_meets to authenticated;  -- staff only, by the policy

drop trigger if exists audit on public.city_meets;
create trigger audit after insert or update or delete on public.city_meets
  for each row execute function public.audit_row();

create table if not exists public.city_meet_rsvps (
  meet_id uuid not null references public.city_meets (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (meet_id, user_id)
);
create index if not exists city_meet_rsvps_user on public.city_meet_rsvps (user_id, created_at desc);
alter table public.city_meet_rsvps enable row level security;
drop policy if exists "own rsvps" on public.city_meet_rsvps;
create policy "own rsvps" on public.city_meet_rsvps for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "ops staff" on public.city_meet_rsvps;
create policy "ops staff" on public.city_meet_rsvps for select to authenticated using ((select public.is_ops()));
revoke all on public.city_meet_rsvps from anon, authenticated;
grant select on public.city_meet_rsvps to authenticated;

-- "going" counts itself, so lists never count rows.
create or replace function public.city_meet_going() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then update city_meets set going = going + 1 where id = new.meet_id;
  else update city_meets set going = greatest(going - 1, 0) where id = old.meet_id; end if;
  return null;
end $$;
revoke all on function public.city_meet_going() from public, anon, authenticated;
drop trigger if exists going on public.city_meet_rsvps;
create trigger going after insert or delete on public.city_meet_rsvps
  for each row execute function public.city_meet_going();

/* ---------- invite a named artisan to a city ---------- */
create table if not exists public.artisan_invites (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  patron_id uuid references public.profiles (id) on delete set null,
  patron_name text not null default '' check (char_length(patron_name) <= 80),
  artisan_id uuid references public.artisans (id) on delete set null,
  artisan_name text not null check (char_length(artisan_name) between 1 and 80),
  city text not null check (char_length(city) between 1 and 40),
  meet_id uuid references public.city_meets (id) on delete set null,
  covers_travel boolean not null default false,
  covers_stay boolean not null default false,
  note text not null default '' check (char_length(note) <= 500),
  status text not null default 'new' check (status in ('new', 'asked', 'accepted', 'declined', 'done')),
  staff_notes text not null default '' check (char_length(staff_notes) <= 2000),
  handled_by text,
  handled_at timestamptz
);
create index if not exists artisan_invites_status on public.artisan_invites (status, created_at);
create index if not exists artisan_invites_patron on public.artisan_invites (patron_id, created_at desc);
alter table public.artisan_invites enable row level security;
drop policy if exists "ops staff" on public.artisan_invites;
create policy "ops staff" on public.artisan_invites for all to authenticated
  using ((select public.is_ops())) with check ((select public.is_ops()));
drop policy if exists "own invites" on public.artisan_invites;
create policy "own invites" on public.artisan_invites for select to authenticated using (patron_id = (select auth.uid()));
revoke all on public.artisan_invites from anon, authenticated;
grant select on public.artisan_invites to authenticated;
grant update (status, staff_notes, handled_by, handled_at) on public.artisan_invites to authenticated;
drop trigger if exists audit on public.artisan_invites;
create trigger audit after insert or update or delete on public.artisan_invites
  for each row execute function public.audit_row();

/* ---------- notifications: patrons in a city, and people going to a meet ---------- */
alter table public.push_jobs add column if not exists meet_id uuid references public.city_meets (id) on delete cascade;
alter table public.push_jobs drop constraint if exists push_jobs_kind_check;
alter table public.push_jobs add constraint push_jobs_kind_check check (kind in ('campaign', 'followers', 'city', 'meet'));
create index if not exists profiles_city_patrons on public.profiles (lower(city), id) where role = 'patron';

-- Next batch of a job (see 20261211150000_scale.sql). New kinds:
--   city: patrons whose city is the meet's city and who keep "tips and updates" on (not the host)
--   meet: everyone going to the meet who keeps order and request updates on
create or replace function public.push_batch(p_job bigint, p_limit int default 500)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare j push_jobs; m city_meets; out jsonb; last text;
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
    if (select count(*) from (select 1 from app_users u where u.id > coalesce(last, '') limit 1) x) = 0 then last := null; end if;
    return jsonb_build_object('rows', out, 'last', last, 'people', (select count(distinct x ->> 'u') from jsonb_array_elements(out) x));
  elsif j.kind = 'city' then
    select * into m from city_meets where id = j.meet_id;
    with pick as (
      select p.id from profiles p
      where p.role = 'patron' and lower(p.city) = lower(m.city) and p.push_updates
        and p.id is distinct from m.host_id and p.id::text > coalesce(j.cursor, '')
      order by p.id limit p_limit
    )
    select (select max(id::text) from pick),
           (select coalesce(jsonb_agg(jsonb_build_object('u', t.user_id, 't', t.token)), '[]'::jsonb)
              from push_tokens t where t.user_id in (select id::text from pick))
      into last, out;
    if (select count(*) from (select 1 from profiles p where p.role = 'patron' and lower(p.city) = lower(m.city) and p.id::text > coalesce(last, '~') limit 1) x) = 0 then last := null; end if;
    return jsonb_build_object('rows', out, 'last', last, 'people', (select count(distinct x ->> 'u') from jsonb_array_elements(out) x));
  elsif j.kind = 'meet' then
    with pick as (
      select r.user_id from city_meet_rsvps r join profiles p on p.id = r.user_id and p.push_orders
      where r.meet_id = j.meet_id and r.user_id::text > coalesce(j.cursor, '')
      order by r.user_id limit p_limit
    )
    select (select max(user_id::text) from pick),
           (select coalesce(jsonb_agg(jsonb_build_object('u', t.user_id, 't', t.token)), '[]'::jsonb)
              from push_tokens t where t.user_id in (select user_id::text from pick))
      into last, out;
    if (select count(*) from (select 1 from city_meet_rsvps r where r.meet_id = j.meet_id and r.user_id::text > coalesce(last, '~') limit 1) x) = 0 then last := null; end if;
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
revoke all on function public.push_batch(bigint, int) from public, anon, authenticated;
grant execute on function public.push_batch(bigint, int) to service_role;

-- Once an hour: meets starting in the next 24 hours remind everyone going (once per meet).
create or replace function public.city_meet_reminders() returns integer
language plpgsql security definer set search_path = public as $$
declare n integer := 0; m record;
begin
  for m in
    update city_meets set reminded = true
    where status = 'open' and not reminded and starts_at between now() and now() + interval '24 hours'
    returning id, title, city, venue, starts_at
  loop
    insert into push_jobs (kind, meet_id, title, body, data, created_by)
    values ('meet', m.id, left('Tomorrow: ' || m.title, 65),
            left('City meet in ' || m.city || coalesce(nullif(' at ' || m.venue, ' at '), '') || ', ' ||
                 to_char(m.starts_at at time zone 'Asia/Kolkata', 'HH12:MI AM') || '. See you there.', 180),
            jsonb_build_object('url', '/melas?meet=' || m.id), 'reminders');
    n := n + 1;
  end loop;
  -- Meets more than a day in the past are closed.
  update city_meets set status = 'done' where status = 'open' and starts_at < now() - interval '1 day';
  return n;
end $$;
revoke all on function public.city_meet_reminders() from public, anon, authenticated;
select cron.schedule('city-meet-reminders', '15 * * * *', $$set statement_timeout = '50s'; select public.city_meet_reminders()$$);
