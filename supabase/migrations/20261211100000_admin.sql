-- Pahun admin panel: craft catalogue, artisan upload queue, staff list, photo storage.
-- Apply with `supabase db push`, or paste into the SQL editor of the Supabase dashboard.

-- Staff who may use the admin panel. Add a row per person (same email as their Supabase login).
create table if not exists public.admins (
  email text primary key,
  name text not null default '',
  created_at timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.admins
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
grant execute on function public.is_admin() to anon, authenticated;

-- Every craft, drafts included. `data` holds the editable fields (name, state, story, photos…).
create table if not exists public.crafts (
  id text primary key check (id ~ '^[a-z0-9]{1,40}$'),
  data jsonb not null,
  visibility text not null default 'draft' check (visibility in ('draft', 'published', 'hidden')),
  rev integer not null default 1,
  updated_at timestamptz not null default now(),
  updated_by text not null default ''
);

-- Artisans' uploads waiting for review. `original` is never changed; `clean` is what gets published.
create table if not exists public.submissions (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'work',
  artisan_id text not null,
  artisan_name text not null,
  craft text,
  lang text,
  original jsonb not null,
  clean jsonb not null,
  tell boolean not null default true,
  status text not null default 'pending' check (status in ('pending', 'changes', 'published', 'rejected')),
  note text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists submissions_status_idx on public.submissions (status, created_at desc);

alter table public.admins enable row level security;
alter table public.crafts enable row level security;
alter table public.submissions enable row level security;

-- Only staff can read or change anything. Artisan uploads arrive through the `submit` Edge
-- Function, which uses the service role. The app reads published crafts from public storage.
drop policy if exists "staff read staff" on public.admins;
create policy "staff read staff" on public.admins for select to authenticated using ((select public.is_admin()));
drop policy if exists "staff manage crafts" on public.crafts;
create policy "staff manage crafts" on public.crafts for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
drop policy if exists "staff manage submissions" on public.submissions;
create policy "staff manage submissions" on public.submissions for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Storage: `content` is public (what the app reads), `uploads` is private (artisans' originals).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('content', 'content', true, 6291456, array['application/json', 'image/jpeg', 'image/png', 'image/webp']),
  ('uploads', 'uploads', false, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "staff read files" on storage.objects;
create policy "staff read files" on storage.objects for select to authenticated
  using (bucket_id in ('content', 'uploads') and (select public.is_admin()));
drop policy if exists "staff add files" on storage.objects;
create policy "staff add files" on storage.objects for insert to authenticated
  with check (bucket_id in ('content', 'uploads') and (select public.is_admin()));
drop policy if exists "staff change files" on storage.objects;
create policy "staff change files" on storage.objects for update to authenticated
  using (bucket_id in ('content', 'uploads') and (select public.is_admin()));
drop policy if exists "staff delete files" on storage.objects;
create policy "staff delete files" on storage.objects for delete to authenticated
  using (bucket_id in ('content', 'uploads') and (select public.is_admin()));
