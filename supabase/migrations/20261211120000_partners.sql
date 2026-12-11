-- Partner approvals: artisans, delivery partners, agents, advertisers, shops and collectives
-- apply (Edge Function `apply`, or staff add them); staff approve, ask for more, reject or
-- suspend. Every status change is written to partner_events by a trigger, so the history
-- can't be skipped or edited from the admin.
-- Safe to run again: the deploy workflow applies every migration on each run.

create table if not exists public.partners (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('artisan', 'delivery', 'agent', 'advertiser', 'retailer', 'collective')),
  status text not null default 'pending' check (status in ('pending', 'info', 'approved', 'rejected', 'suspended')),
  name text not null,
  org text,
  phone text,
  email text,
  city text,
  state text,
  about text,
  details jsonb not null default '{}'::jsonb,   -- type-specific answers
  docs jsonb not null default '[]'::jsonb,      -- [{ path, label }] in the private uploads bucket
  payout jsonb,                                 -- { method: 'UPI' | 'Bank', upi?, holder?, account?, ifsc? }
  checks jsonb not null default '{}'::jsonb,    -- which "before approving" checks staff ticked
  code text unique,                             -- agent referral code, issued on approval
  note text,                                    -- reason shown to the partner (reject, suspend, need info)
  staff_note text,                              -- internal only
  source text not null default 'app' check (source in ('app', 'website', 'staff')),
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists partners_type_status on public.partners (type, status);
create index if not exists partners_phone on public.partners (phone);

create table if not exists public.partner_events (
  id bigint generated always as identity primary key,
  partner_id uuid not null references public.partners (id) on delete cascade,
  at timestamptz not null default now(),
  by text,
  action text not null,
  from_status text,
  to_status text,
  note text
);
create index if not exists partner_events_partner on public.partner_events (partner_id, at);

-- History and agent codes are set on the server, whatever the browser sends.
create or replace function public.partners_track() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  actor text := coalesce(auth.jwt() ->> 'email', 'applicant');
begin
  if tg_op = 'INSERT' then
    insert into partner_events (partner_id, by, action, to_status)
      values (new.id, case when new.source = 'staff' then actor else 'applicant' end, 'applied', new.status);
    return new;
  end if;
  new.updated_at := now();
  if new.status is distinct from old.status then
    new.reviewed_by := actor;
    new.reviewed_at := now();
    if new.status = 'approved' and new.type = 'agent' and new.code is null then
      loop
        new.code := 'PAH' || upper(substr(md5(gen_random_uuid()::text), 1, 5));
        exit when not exists (select 1 from partners where code = new.code);
      end loop;
    end if;
    insert into partner_events (partner_id, by, action, from_status, to_status, note)
      values (new.id, actor, 'status', old.status, new.status, new.note);
  elsif new.staff_note is distinct from old.staff_note then
    insert into partner_events (partner_id, by, action, note) values (new.id, actor, 'staff note', new.staff_note);
  end if;
  return new;
end $$;

drop trigger if exists partners_track_ins on public.partners;
create trigger partners_track_ins after insert on public.partners for each row execute function public.partners_track();
drop trigger if exists partners_track_upd on public.partners;
create trigger partners_track_upd before update on public.partners for each row execute function public.partners_track();

alter table public.partners enable row level security;
alter table public.partner_events enable row level security;
drop policy if exists "staff manage partners" on public.partners;
create policy "staff manage partners" on public.partners for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
-- Staff can read the history but not change or delete it.
drop policy if exists "staff read partner history" on public.partner_events;
create policy "staff read partner history" on public.partner_events for select to authenticated using ((select public.is_admin()));

-- Applicants may attach ID or registration papers as PDF.
update storage.buckets
  set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
  where id = 'uploads';
