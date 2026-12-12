-- Artisans to invite (outreach list). Filled by staff from public award lists, for example
-- the Ministry of Textiles' Shilp Guru and National Handicrafts Awards. These people have
-- not joined Pahun: nothing here is shown in the app or on the website. Staff with the
-- 2-step code only, and every change is written to the audit log.
create table if not exists public.artisan_leads (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null check (length(name) between 1 and 120),
  craft text not null default '' check (length(craft) <= 160),
  state text not null default '' check (length(state) <= 60),
  award text not null default '' check (length(award) <= 60),
  award_year integer check (award_year between 1960 and 2100),
  source text not null default '' check (length(source) <= 400),
  status text not null default 'to_contact' check (status in ('to_contact', 'contacted', 'interested', 'joined', 'declined', 'do_not_contact')),
  notes text not null default '' check (length(notes) <= 2000),
  handled_by text,
  handled_at timestamptz,
  unique (name, craft, award_year)
);
create index if not exists artisan_leads_status on public.artisan_leads (status, state);

alter table public.artisan_leads enable row level security;
drop policy if exists "ops staff" on public.artisan_leads;
create policy "ops staff" on public.artisan_leads for all to authenticated
  using ((select public.is_ops())) with check ((select public.is_ops()));
grant select, insert, update, delete on public.artisan_leads to authenticated;

drop trigger if exists audit on public.artisan_leads;
create trigger audit after insert or update or delete on public.artisan_leads
  for each row execute function public.audit_row();
