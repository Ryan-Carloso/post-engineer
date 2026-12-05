insert into storage.buckets (id, name, public)
values ('videos', 'videos', false)
on conflict (id) do nothing;

create policy "videos_select_own"
on storage.objects for select
using (
  bucket_id = 'videos'
  and split_part(name, '/', 1) = auth.uid()::text
);

create policy "videos_insert_own"
on storage.objects for insert
with check (
  bucket_id = 'videos'
  and split_part(name, '/', 1) = auth.uid()::text
);

create policy "videos_update_own"
on storage.objects for update
using (
  bucket_id = 'videos'
  and split_part(name, '/', 1) = auth.uid()::text
);

create policy "videos_delete_own"
on storage.objects for delete
using (
  bucket_id = 'videos'
  and split_part(name, '/', 1) = auth.uid()::text
);
