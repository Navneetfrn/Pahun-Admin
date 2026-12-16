-- A city meet can't go over its seats. The server checked "going < seats" and then added the
-- RSVP, so two people tapping at once for the last seat both got in. Now the check runs inside
-- the insert, with the meet's row locked, so only one of them does.
-- Safe to run again.
create or replace function public.city_meet_seat_check() returns trigger
language plpgsql security definer set search_path = public as $$
declare m city_meets;
begin
  -- Already going (a repeated tap): let the insert meet its conflict as before.
  if exists (select 1 from city_meet_rsvps where meet_id = new.meet_id and user_id = new.user_id) then return new; end if;
  select * into m from city_meets where id = new.meet_id for update;
  if m.going >= m.seats then
    raise exception 'This meet is full' using errcode = 'P0001', hint = 'meet_full';
  end if;
  return new;
end $$;
revoke all on function public.city_meet_seat_check() from public, anon, authenticated;
drop trigger if exists seat_check on public.city_meet_rsvps;
create trigger seat_check before insert on public.city_meet_rsvps
  for each row execute function public.city_meet_seat_check();
