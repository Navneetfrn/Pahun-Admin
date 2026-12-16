-- Live updates for the phone app (Edge Function `updates`, see supabase/functions/_shared/updates.ts).
-- Public so phones can download the signed bundle, images and fonts from the CDN. Nobody can list
-- it, and there are no write policies: only the `updates` function (service role) stores files,
-- and only for GitHub Actions in Pahun-App on main. Every file the app runs was signed in GitHub.
insert into storage.buckets (id, name, public, file_size_limit)
values ('app-updates', 'app-updates', true, 52428800)
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit;
