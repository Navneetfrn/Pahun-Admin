-- The craft catalogue and the artisan upload queue also need the 2-step code (aal2), like the
-- ops pages. Before, a staff password alone could change what the app shows.
drop policy if exists "staff read staff" on public.admins;
create policy "staff read staff" on public.admins for select to authenticated using ((select public.is_admin()));
drop policy if exists "staff manage crafts" on public.crafts;
create policy "staff manage crafts" on public.crafts for all to authenticated using ((select public.is_ops())) with check ((select public.is_ops()));
drop policy if exists "staff manage submissions" on public.submissions;
create policy "staff manage submissions" on public.submissions for all to authenticated using ((select public.is_ops())) with check ((select public.is_ops()));

drop policy if exists "staff read files" on storage.objects;
create policy "staff read files" on storage.objects for select to authenticated
  using (bucket_id in ('content', 'uploads') and (select public.is_ops()));
drop policy if exists "staff add files" on storage.objects;
create policy "staff add files" on storage.objects for insert to authenticated
  with check (bucket_id in ('content', 'uploads') and (select public.is_ops()));
drop policy if exists "staff change files" on storage.objects;
create policy "staff change files" on storage.objects for update to authenticated
  using (bucket_id in ('content', 'uploads') and (select public.is_ops()));
drop policy if exists "staff delete files" on storage.objects;
create policy "staff delete files" on storage.objects for delete to authenticated
  using (bucket_id in ('content', 'uploads') and (select public.is_ops()));

-- Uploaded papers and photos: 5 MB each (the functions check the real content too).
update storage.buckets set file_size_limit = 5242880 where id = 'uploads';

-- Staff list itself can't be changed from the browser: add staff in the Supabase dashboard.
revoke insert, update, delete on public.admins from authenticated;

-- Users page export: at most 1,000 rows a call (the admin pages through up to 10,000).
