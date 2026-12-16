-- Privacy requests under India's DPDP Act: see, correct, erase, withdraw consent, nominate
-- someone, or complain. People send them from the app (Profile > Help & account > Your data),
-- the `api` function writes them (service role), and staff work them in the admin panel
-- (Inbox > Privacy requests), each with a due date. People read only their own.
-- "Download my data" answers at once in the app and is also recorded here as an access request
-- that is already done, so there is one record of every request.

create table if not exists public.privacy_requests (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid references public.profiles (id) on delete set null,
  kind text not null check (kind in ('access', 'correct', 'erase', 'withdraw', 'nominate', 'complain')),
  note text not null default '' check (char_length(note) <= 1000),
  -- For a nominee: who acts for the person if they die or cannot act (DPDP section 14).
  nominee_name text check (char_length(nominee_name) <= 80),
  nominee_contact text check (char_length(nominee_contact) <= 120),
  status text not null default 'open' check (status in ('open', 'done', 'refused')),
  due_at timestamptz not null default now() + interval '30 days',
  answer text not null default '' check (char_length(answer) <= 1000),
  handled_by text,
  handled_at timestamptz
);
create index if not exists privacy_requests_open on public.privacy_requests (status, due_at);
create index if not exists privacy_requests_user on public.privacy_requests (user_id, created_at desc) where user_id is not null;

alter table public.privacy_requests enable row level security;
drop policy if exists "own requests" on public.privacy_requests;
create policy "own requests" on public.privacy_requests for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "ops staff" on public.privacy_requests;
create policy "ops staff" on public.privacy_requests for all to authenticated
  using ((select public.is_ops())) with check ((select public.is_ops()));
grant select, update on public.privacy_requests to authenticated;

drop trigger if exists audit on public.privacy_requests;
create trigger audit after update or delete on public.privacy_requests
  for each row execute function public.audit_row();
