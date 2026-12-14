-- Patron titles, step 3: bringing artisans onto Pahun, thank-you notes from artisans, and
-- patrons' words of support on artisan pages. Points are awarded here by the database only.
-- Safe to run again.

insert into public.point_rules (kind, points, daily_cap, about) values
  ('referral_undo', -100, null, 'An invited artisan turned out not to be real: the sign-up points go back')
on conflict (kind) do nothing;

/* ---------- bring an artisan ---------- */
-- A patron names an artisan who isn't on Pahun yet. Points come in three steps as the artisan
-- signs up (their application's phone matches), is approved by staff, and makes a first sale.
-- One credit per phone number (the first valid invite); an invite not verified in 90 days expires.
create table if not exists public.artisan_referrals (
  id uuid primary key default gen_random_uuid(),
  patron_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  craft text not null default '' check (char_length(craft) <= 80),
  village text not null default '' check (char_length(village) <= 80),
  phone_key text not null check (phone_key ~ '^[0-9]{10}$'),   -- last 10 digits, never shown back
  status text not null default 'invited' check (status in ('invited', 'signed_up', 'verified', 'first_sale', 'expired', 'rejected')),
  partner_id uuid references public.partners (id) on delete set null,
  artisan_id uuid references public.artisans (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '90 days',
  updated_at timestamptz not null default now()
);
create unique index if not exists artisan_referrals_phone_live on public.artisan_referrals (phone_key) where status <> 'expired' and status <> 'rejected';
create index if not exists artisan_referrals_patron on public.artisan_referrals (patron_id, created_at desc);
create index if not exists artisan_referrals_status on public.artisan_referrals (status, created_at);
create index if not exists artisan_referrals_artisan on public.artisan_referrals (artisan_id) where artisan_id is not null;

create or replace function public.phone_key(p text) returns text language sql immutable as $$
  select nullif(right(regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g'), 10), '')
$$;

-- Applications: sign-up, approval and rejection move the matching invite along.
create or replace function public.partners_referral() returns trigger
language plpgsql security definer set search_path = public as $$
declare r artisan_referrals; k text := phone_key(new.phone);
begin
  if new.type <> 'artisan' or k is null or length(k) <> 10 then return null; end if;
  select * into r from artisan_referrals
   where phone_key = k and status in ('invited', 'signed_up', 'verified') order by created_at limit 1;
  if not found then return null; end if;
  if r.status = 'invited' and r.expires_at > now() then
    update artisan_referrals set status = 'signed_up', partner_id = new.id, updated_at = now() where id = r.id;
    perform award_points(r.patron_id, 'invite_signup', r.id::text);
    r.status := 'signed_up';
  end if;
  if r.status = 'signed_up' and new.status = 'approved' then
    update artisan_referrals set status = 'verified', artisan_id = new.user_id, partner_id = new.id, updated_at = now() where id = r.id;
    insert into patron_stats (patron_id, verified) values (r.patron_id, 1)
    on conflict (patron_id) do update set verified = patron_stats.verified + 1, updated_at = now();
    perform award_points(r.patron_id, 'artisan_verified', r.id::text);
    perform patron_relevel(r.patron_id);
  elsif r.status = 'signed_up' and new.status = 'rejected' then
    update artisan_referrals set status = 'rejected', updated_at = now() where id = r.id;
    perform award_points(r.patron_id, 'referral_undo', r.id::text);
  end if;
  return null;
end $$;
revoke all on function public.partners_referral() from public, anon, authenticated;
drop trigger if exists partners_referral on public.partners;
create trigger partners_referral after insert or update of status, phone on public.partners
  for each row execute function public.partners_referral();

-- First paid order of an artisan a patron brought in.
create or replace function public.orders_referral_sale() returns trigger
language plpgsql security definer set search_path = public as $$
declare r artisan_referrals;
begin
  if new.status = 'new' and old.status = 'awaiting_payment' and new.artisan_uid is not null then
    select * into r from artisan_referrals where artisan_id = new.artisan_uid and status = 'verified' limit 1;
    if found then
      update artisan_referrals set status = 'first_sale', updated_at = now() where id = r.id;
      insert into patron_stats (patron_id, first_sales) values (r.patron_id, 1)
      on conflict (patron_id) do update set first_sales = patron_stats.first_sales + 1, updated_at = now();
      perform award_points(r.patron_id, 'artisan_first_sale', r.id::text);
      perform patron_relevel(r.patron_id);
    end if;
  end if;
  return null;
end $$;
revoke all on function public.orders_referral_sale() from public, anon, authenticated;
drop trigger if exists orders_referral_sale on public.orders;
create trigger orders_referral_sale after update of status on public.orders for each row execute function public.orders_referral_sale();

/* ---------- thank-you notes from artisans ---------- */
create table if not exists public.thank_notes (
  id uuid primary key default gen_random_uuid(),
  artisan_id uuid not null references public.artisans (id) on delete cascade,
  patron_id uuid not null references public.profiles (id) on delete cascade,
  note text not null default '' check (char_length(note) <= 120),
  created_at timestamptz not null default now()
);
create index if not exists thank_notes_patron on public.thank_notes (patron_id, created_at desc);
create index if not exists thank_notes_artisan on public.thank_notes (artisan_id, created_at desc);

-- Points for the patron: once per artisan per month, so an artisan can't be pushed to send many.
create or replace function public.thank_notes_points() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform award_points(new.patron_id, 'thanks_received', new.artisan_id::text || '@' || to_char(new.created_at, 'YYYY-MM'));
  return null;
end $$;
revoke all on function public.thank_notes_points() from public, anon, authenticated;
drop trigger if exists thank_notes_points on public.thank_notes;
create trigger thank_notes_points after insert on public.thank_notes for each row execute function public.thank_notes_points();

-- My Network: how many notes and from how many artisans, plus the latest 50.
create or replace function public.my_thanks() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'notes', (select count(*) from thank_notes where patron_id = auth.uid()),
    'artisans', (select count(distinct artisan_id) from thank_notes where patron_id = auth.uid()),
    'latest', coalesce((select jsonb_agg(x order by x.at desc) from (
      select t.id, a.name as artisan, a.slug, a.avatar, t.note, t.created_at as at
      from thank_notes t join artisans a on a.id = t.artisan_id
      where t.patron_id = auth.uid() order by t.created_at desc limit 50) x), '[]'::jsonb))
$$;
revoke all on function public.my_thanks() from public, anon;
grant execute on function public.my_thanks() to authenticated;

/* ---------- words of support ---------- */
-- 50 to 100 words from a patron about an artisan. No rating anywhere. The artisan approves each
-- one before it shows and can hide it any time; messages with links, numbers, prices or abuse
-- are held for staff first. One message per patron per artisan (editing replaces it).
create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  artisan_id uuid not null references public.artisans (id) on delete cascade,
  patron_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(body) between 40 and 800),
  status text not null default 'pending' check (status in ('held', 'pending', 'published', 'hidden', 'removed')),
  hold_reason text check (char_length(hold_reason) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (artisan_id, patron_id)
);
create index if not exists support_messages_artisan on public.support_messages (artisan_id, status, updated_at desc);
create index if not exists support_messages_held on public.support_messages (status, updated_at) where status = 'held';

-- Published for the first time: the patron's points (once per artisan).
create or replace function public.support_messages_points() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'published' and old.status is distinct from 'published' then
    perform award_points(new.patron_id, 'support_message', new.artisan_id::text);
  end if;
  return null;
end $$;
revoke all on function public.support_messages_points() from public, anon, authenticated;
drop trigger if exists support_messages_points on public.support_messages;
create trigger support_messages_points after update of status on public.support_messages for each row execute function public.support_messages_points();

-- The artisan page: published messages with the patron's first name, title and city. 50 a page.
-- p_artisan: the artisan's id or their page name (slug), as the app knows either.
create or replace function public.support_for(p_artisan text, p_before timestamptz default null) returns jsonb
language sql stable security definer set search_path = public as $$
  with a as (select id from artisans where visible and (id::text = p_artisan or slug = p_artisan) limit 1)
  select coalesce(jsonb_agg(x order by x.at desc), '[]'::jsonb) from (
    select m.id, split_part(p.name, ' ', 1) as name, p.city, l.title, m.body, m.updated_at as at
    from support_messages m
    join a on a.id = m.artisan_id
    join profiles p on p.id = m.patron_id
    left join patron_stats s on s.patron_id = m.patron_id
    left join patron_levels l on l.level = coalesce(s.level, 1)
    where m.status = 'published' and (p_before is null or m.updated_at < p_before)
    order by m.updated_at desc limit 50) x
$$;
revoke all on function public.support_for(text, timestamptz) from public;
grant execute on function public.support_for(text, timestamptz) to anon, authenticated;

/* ---------- row rules and rights ---------- */
alter table public.artisan_referrals enable row level security;
alter table public.thank_notes enable row level security;
alter table public.support_messages enable row level security;

drop policy if exists "own referrals" on public.artisan_referrals;
create policy "own referrals" on public.artisan_referrals for select to authenticated using (patron_id = (select auth.uid()));
drop policy if exists "ops staff" on public.artisan_referrals;
create policy "ops staff" on public.artisan_referrals for all to authenticated using ((select public.is_ops())) with check ((select public.is_ops()));

drop policy if exists "thanks to me" on public.thank_notes;
create policy "thanks to me" on public.thank_notes for select to authenticated using (patron_id = (select auth.uid()));
drop policy if exists "thanks from me" on public.thank_notes;
create policy "thanks from me" on public.thank_notes for select to authenticated using (artisan_id = (select auth.uid()));
drop policy if exists "ops staff" on public.thank_notes;
create policy "ops staff" on public.thank_notes for select to authenticated using ((select public.is_ops()));

drop policy if exists "my words" on public.support_messages;
create policy "my words" on public.support_messages for select to authenticated using (patron_id = (select auth.uid()));
drop policy if exists "words about me" on public.support_messages;
create policy "words about me" on public.support_messages for select to authenticated using (artisan_id = (select auth.uid()));
drop policy if exists "ops staff" on public.support_messages;
create policy "ops staff" on public.support_messages for all to authenticated using ((select public.is_ops())) with check ((select public.is_ops()));

revoke all on public.artisan_referrals, public.thank_notes, public.support_messages from anon, authenticated;
grant select (id, patron_id, name, craft, village, status, created_at, expires_at) on public.artisan_referrals to authenticated;
grant update (status) on public.artisan_referrals to authenticated;
grant select on public.thank_notes, public.support_messages to authenticated;
grant update (status, updated_at) on public.support_messages to authenticated;   -- staff only, by the row rule

drop trigger if exists audit on public.artisan_referrals;
create trigger audit after insert or update or delete on public.artisan_referrals for each row execute function public.audit_row();
drop trigger if exists audit on public.support_messages;
create trigger audit after update or delete on public.support_messages for each row execute function public.audit_row();

-- Nightly: invites nobody verified in 90 days expire, so the phone number can be invited again.
select cron.schedule('referrals-expire', '50 21 * * *', $$update public.artisan_referrals set status = 'expired', updated_at = now() where status = 'invited' and expires_at < now()$$);
