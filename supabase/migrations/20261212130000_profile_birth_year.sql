-- Profile setup after the first sign-in asks for age. We keep the birth year (not the age,
-- which changes) and only for the person themselves; staff see it in the users list.
alter table public.profiles add column if not exists birth_year integer
  check (birth_year between 1900 and 2100);
-- The person may edit their own birth year, like name, city and state.
grant update (birth_year) on public.profiles to authenticated;
