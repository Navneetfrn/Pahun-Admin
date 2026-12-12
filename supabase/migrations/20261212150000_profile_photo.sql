-- Profile photos. Each person keeps one picture at avatars/<their id>/avatar.jpg.
-- The app shrinks it to 512 px JPEG before upload (about 50 KB); the bucket refuses anything
-- over 1 MB or that isn't an image. The bucket is public so photos load fast from the CDN,
-- like any profile picture; nobody can list it, and only the owner can add, replace or delete theirs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- One fixed file name per person, so a photo can never land in someone else's folder.
drop policy if exists "own avatar read" on storage.objects;
create policy "own avatar read" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg');
drop policy if exists "own avatar add" on storage.objects;
create policy "own avatar add" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg');
drop policy if exists "own avatar replace" on storage.objects;
create policy "own avatar replace" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg')
  with check (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg');
drop policy if exists "own avatar delete" on storage.objects;
create policy "own avatar delete" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and name = (select auth.uid())::text || '/avatar.jpg');

-- When the photo last changed (null = no photo). The app builds the address from the person's
-- id and adds this as ?v= so a new photo shows at once. No free-text URL, so nothing can point
-- a profile at another site.
alter table public.profiles add column if not exists avatar_at timestamptz;
grant update (avatar_at) on public.profiles to authenticated;
