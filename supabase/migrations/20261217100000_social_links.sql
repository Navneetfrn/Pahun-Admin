-- Social links (Instagram, YouTube, Facebook and so on) that people add in their Profile.
-- Before this they were kept only on the phone, so they were lost on a new phone and never
-- showed on an artisan's public page.
--   artisans.socials: shown on the artisan's public page (anyone may read approved pages).
--   profiles.socials: a patron's own links; only they and staff can read them.
-- A small object of { "Instagram": "@handle or link", ... }: at most 12 entries, 2 KB in all.
-- People write only this column of their own row (row rules already limit them to their own).

create or replace function public.socials_ok(s jsonb) returns boolean
language sql immutable as $$
  select jsonb_typeof(s) = 'object'
    and pg_column_size(s) <= 2048
    and (select count(*) from jsonb_object_keys(s)) <= 12
    and not exists (select 1 from jsonb_each(s) e where jsonb_typeof(e.value) <> 'string' or char_length(e.key) > 30 or char_length(e.value #>> '{}') > 200)
$$;

alter table public.artisans add column if not exists socials jsonb not null default '{}'::jsonb;
alter table public.profiles add column if not exists socials jsonb not null default '{}'::jsonb;

alter table public.artisans drop constraint if exists artisans_socials_ok;
alter table public.artisans add constraint artisans_socials_ok check (public.socials_ok(socials));
alter table public.profiles drop constraint if exists profiles_socials_ok;
alter table public.profiles add constraint profiles_socials_ok check (public.socials_ok(socials));

grant update (socials) on public.profiles to authenticated;
grant update (socials) on public.artisans to authenticated;
