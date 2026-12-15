-- Staff hide flag for pieces (security audit 11 Dec, L1; progress board PA20).
-- Before: a piece has only live/hidden, so an artisan could switch a piece that staff hid back
-- to live. Now staff set hidden_by_staff, and while it is on the artisan's own updates can't make
-- the piece live again. Staff (2-step code) clear the flag to let it show.
-- Safe to run again.
alter table public.works add column if not exists hidden_by_staff boolean not null default false;

create or replace function public.works_guard() returns trigger
language plpgsql security invoker set search_path = public as $$
declare st text := new.status; sk int := new.stock;
begin
  -- current_user, not the login's role: the database's own counters (security definer) may change these.
  if current_user = 'authenticated' and not public.is_ops() then
    new := old;
    new.status := case when old.hidden_by_staff then 'hidden' else st end;
    new.stock := sk;
  end if;
  -- Staff hiding a piece always takes it off the app.
  if new.hidden_by_staff then new.status := 'hidden'; end if;
  return new;
end $$;
