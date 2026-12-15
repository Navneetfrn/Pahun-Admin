-- Pre-printed QR stickers for artisans' stalls (first used at Surajkund Mela).
--
-- Staff make a batch of codes before a mela and print them (ops page > QR stickers > Make QR
-- codes). Each sticker carries a number (#001) and a random link pahun.in/q/<code>, so nobody can
-- guess or fake one. At the stall, staff scan the sticker and link it to the artisan in one step
-- (the `api` function, POST /ops/stall-link, also makes the artisan's account). Visitors who
-- scan it land on that artisan's page; an unlinked sticker says the stall is joining soon.
-- Safe to run again: the deploy workflow applies every migration on each run.

create table if not exists public.stall_codes (
  code text primary key check (code ~ '^[A-HJ-KM-NP-Z2-9]{6}$'),   -- no I, L, O, 0 or 1: easy to read out
  number integer not null unique check (number between 1 and 99999),  -- printed on the sticker as #001
  batch text not null default '' check (char_length(batch) <= 60),    -- e.g. "Surajkund 2027"
  artisan_id uuid references public.artisans (id) on delete set null,
  stall text check (char_length(stall) <= 20),                         -- stall number at the mela
  linked_at timestamptz,
  linked_by text,
  scans integer not null default 0,
  last_scan_at timestamptz,
  created_at timestamptz not null default now(),
  created_by text
);
create index if not exists stall_codes_artisan on public.stall_codes (artisan_id) where artisan_id is not null;
create index if not exists stall_codes_batch on public.stall_codes (batch, number);

alter table public.stall_codes enable row level security;
drop policy if exists "ops staff" on public.stall_codes;
create policy "ops staff" on public.stall_codes for select to authenticated using ((select public.is_ops()));
revoke all on public.stall_codes from anon, authenticated;
grant select on public.stall_codes to authenticated;

drop trigger if exists audit on public.stall_codes;
-- Staff changes only (making, linking, unlinking); visitors' scans are not staff actions.
create trigger audit after insert or delete or update of artisan_id, stall on public.stall_codes
  for each row execute function public.audit_row();

/* ---------- staff: make a batch ---------- */
-- Makes p_count new codes (1 to 500 a call), numbered on from the highest number so far.
-- Returns them in number order, ready to print.
create or replace function public.stall_codes_make(p_count int, p_batch text default '')
returns setof public.stall_codes language plpgsql security definer set search_path = public as $$
declare n int; c text; made int := 0; who text := coalesce(auth.jwt() ->> 'email', 'staff');
begin
  if not public.is_ops() then raise exception 'Staff with the 2-step code only' using errcode = '42501'; end if;
  if p_count is null or p_count < 1 or p_count > 500 then raise exception 'Make 1 to 500 codes at a time' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtext('stall_codes_make'));   -- two staff at once don't get the same numbers
  select coalesce(max(number), 0) into n from stall_codes;
  while made < p_count loop
    -- gen_random_uuid() draws from the system's secure random source (random() does not).
    c := (select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + get_byte(b, i) % 31, 1), '' order by i)
          from (select uuid_send(gen_random_uuid()) as b) r, generate_series(0, 5) i);
    begin
      insert into stall_codes (code, number, batch, created_by) values (c, n + made + 1, left(trim(coalesce(p_batch, '')), 60), who);
      made := made + 1;
    exception when unique_violation then null;   -- a code clash (about 1 in a million): draw again
    end;
  end loop;
  return query select * from stall_codes where number > n order by number;
end $$;
revoke all on function public.stall_codes_make(int, text) from public, anon;
grant execute on function public.stall_codes_make(int, text) to authenticated;

/* ---------- staff: unlink a sticker put on the wrong stall ---------- */
create or replace function public.stall_code_unlink(p_code text) returns public.stall_codes
language plpgsql security definer set search_path = public as $$
declare r stall_codes;
begin
  if not public.is_ops() then raise exception 'Staff with the 2-step code only' using errcode = '42501'; end if;
  update stall_codes set artisan_id = null, stall = null, linked_at = null, linked_by = null
  where code = upper(p_code) returning * into r;
  if not found then raise exception 'No sticker with that code' using errcode = 'P0002'; end if;
  return r;
end $$;
revoke all on function public.stall_code_unlink(text) from public, anon;
grant execute on function public.stall_code_unlink(text) to authenticated;

/* ---------- staff: link a sticker to an artisan who is already on Pahun ---------- */
-- New artisans go through the `api` function, which also makes their account.
create or replace function public.stall_code_link(p_code text, p_artisan uuid, p_stall text default null) returns public.stall_codes
language plpgsql security definer set search_path = public as $$
declare r stall_codes;
begin
  if not public.is_ops() then raise exception 'Staff with the 2-step code only' using errcode = '42501'; end if;
  if not exists (select 1 from artisans where id = p_artisan) then raise exception 'Artisan not found' using errcode = 'P0002'; end if;
  update stall_codes set artisan_id = p_artisan, stall = nullif(left(trim(coalesce(p_stall, '')), 20), ''),
         linked_at = now(), linked_by = coalesce(auth.jwt() ->> 'email', 'staff')
  where code = upper(p_code) returning * into r;
  if not found then raise exception 'No sticker with that code' using errcode = 'P0002'; end if;
  return r;
end $$;
revoke all on function public.stall_code_link(text, uuid, text) from public, anon;
grant execute on function public.stall_code_link(text, uuid, text) to authenticated;

/* ---------- anyone: a visitor scans a sticker ---------- */
-- { status: 'linked', artisan: {...} } | { status: 'unused', number? } | { status: 'unknown' } (not a code at all).
-- Counts the scan (a rough number for staff: which stalls get looked at). Only a public artisan
-- page is ever returned; a hidden one reads as "joining soon".
create or replace function public.stall_code_open(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r stall_codes; a artisans;
begin
  if p_code is null or upper(p_code) !~ '^[A-HJ-KM-NP-Z2-9]{6}$' then return jsonb_build_object('status', 'unknown'); end if;
  update stall_codes set scans = scans + 1, last_scan_at = now() where code = upper(p_code) returning * into r;
  -- A well-formed code that was never printed reads like an unlinked sticker, so guessing codes
  -- can't find the free ones to claim.
  if not found then return jsonb_build_object('status', 'unused'); end if;
  if r.artisan_id is not null then
    select * into a from artisans where id = r.artisan_id and visible;
  end if;
  if a.id is null then return jsonb_build_object('status', 'unused', 'number', r.number); end if;
  return jsonb_build_object('status', 'linked', 'number', r.number, 'artisan', jsonb_build_object(
    'id', a.id, 'slug', a.slug, 'name', a.name, 'craft', a.craft, 'village', a.village, 'state', a.state,
    'bio', a.bio, 'avatar', a.avatar, 'verified', a.verified, 'followers', a.followers));
end $$;
revoke all on function public.stall_code_open(text) from public;
grant execute on function public.stall_code_open(text) to anon, authenticated;

/* ---------- the ops page list ---------- */
-- Codes with the linked artisan's name and craft, for the staff table (500 a page, newest numbers first).
create or replace view public.stall_codes_list with (security_invoker = true) as
  select s.*, a.name as artisan_name, a.craft as artisan_craft, a.slug as artisan_slug
  from stall_codes s left join artisans a on a.id = s.artisan_id;
revoke all on public.stall_codes_list from anon, authenticated;
grant select on public.stall_codes_list to authenticated;
