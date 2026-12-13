-- A contact mobile number people add themselves in Edit profile (useful when they signed in
-- with Google or Apple and have no sign-in phone). Kept apart from `phone`, the verified
-- sign-in number. Only the person and staff can read it.
alter table public.profiles add column if not exists mobile text
  check (mobile ~ '^\+[1-9][0-9]{9,14}$');
grant update (mobile) on public.profiles to authenticated;
