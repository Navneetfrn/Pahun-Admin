-- Offline classes. An artisan asks Pahun to organise a class in a city (app: Melas > Organize a
-- class). Staff find the venue, do the publicity and open seats. Rows are written only by the
-- api function (service role) after it checks the caller is an artisan and takes a daily slot.
-- Staff with the 2-step code read and update them in the admin panel; an artisan can read
-- their own. Every staff change is written to the audit log.
create table if not exists public.class_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  artisan_id uuid references public.profiles (id) on delete set null,
  artisan_name text not null default '' check (char_length(artisan_name) <= 80),
  title text not null check (char_length(title) between 1 and 60),
  city text not null check (char_length(city) between 1 and 40),
  seats integer not null check (seats between 5 and 60),
  price_inr integer not null default 0 check (price_inr between 0 and 20000),
  booking_days integer not null default 14 check (booking_days between 3 and 30),
  status text not null default 'new' check (status in ('new', 'venue', 'open', 'done', 'declined')),
  venue text not null default '' check (char_length(venue) <= 160),
  class_date date,
  notes text not null default '' check (char_length(notes) <= 2000),
  handled_by text,
  handled_at timestamptz
);
create index if not exists class_requests_status on public.class_requests (status, created_at);
create index if not exists class_requests_artisan on public.class_requests (artisan_id, created_at desc);

alter table public.class_requests enable row level security;
drop policy if exists "ops staff" on public.class_requests;
create policy "ops staff" on public.class_requests for all to authenticated
  using ((select public.is_ops())) with check ((select public.is_ops()));
drop policy if exists "own class requests" on public.class_requests;
create policy "own class requests" on public.class_requests for select to authenticated
  using (artisan_id = (select auth.uid()));

-- Staff change status, venue, date and notes; nobody inserts from the browser.
revoke all on public.class_requests from anon, authenticated;
grant select on public.class_requests to authenticated;
grant update (status, venue, class_date, notes, handled_by, handled_at) on public.class_requests to authenticated;

drop trigger if exists audit on public.class_requests;
create trigger audit after insert or update or delete on public.class_requests
  for each row execute function public.audit_row();
