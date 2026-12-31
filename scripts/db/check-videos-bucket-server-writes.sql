begin;

create function pg_temp.expect_value(p_sql text, p_value text, p_label text)
returns void
language plpgsql
as $$
declare
  v_value text;
begin
  execute p_sql into v_value;
  if v_value is distinct from p_value then
    raise exception '% expected % but got %', p_label, p_value, v_value;
  end if;
end;
$$;

create function pg_temp.expect_state(p_sql text, p_state text, p_label text)
returns void
language plpgsql
as $$
declare
  v_state text;
begin
  begin
    execute p_sql;
    v_state := 'ok';
  exception
    when others then
      v_state := sqlstate;
  end;
  if v_state is distinct from p_state then
    raise exception '% expected sqlstate % but got %', p_label, p_state, v_state;
  end if;
end;
$$;

-- Real Supabase enables RLS on storage.objects; the CI stub starts with it
-- disabled, so turn it on here or the policies would not be enforced.
alter table storage.objects enable row level security;
grant usage on schema storage to authenticated, service_role;
grant select, insert, update, delete on storage.objects to authenticated, service_role;
grant select on storage.buckets to authenticated, service_role;

insert into storage.objects (id, bucket_id, name)
values (
  '11111111-1111-1111-1111-111111111111',
  'videos',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/direct-uploads/legacy.mp4'
);

select pg_temp.expect_value(
  $$select file_size_limit::text from storage.buckets where id = 'videos'$$,
  '209715200',
  'videos bucket file_size_limit is the 200 MB app cap'
);
select pg_temp.expect_value(
  $$select array_to_string(allowed_mime_types, ',') from storage.buckets where id = 'videos'$$,
  'video/mp4,video/quicktime,image/jpeg,image/png,image/webp',
  'videos bucket allowed_mime_types'
);
select pg_temp.expect_value(
  $$select count(*)::text from pg_catalog.pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname in ('videos_insert_own', 'videos_update_own')$$,
  '0',
  'signed-in write policies on the videos bucket are gone'
);
select pg_temp.expect_value(
  $$select count(*)::text from pg_catalog.pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname = 'videos_select_own'$$,
  '1',
  'owner select policy on the videos bucket stays'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', true);

select pg_temp.expect_state(
  $$insert into storage.objects (id, bucket_id, name)
    values (
      '22222222-2222-2222-2222-222222222222',
      'videos',
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/direct-uploads/sneaky.mp4'
    )$$,
  '42501',
  'signed-in direct insert into the videos bucket'
);

do $$
declare
  v_updated integer;
begin
  update storage.objects
  set name = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/direct-uploads/legacy-renamed.mp4'
  where id = '11111111-1111-1111-1111-111111111111';
  get diagnostics v_updated = row_count;
  if v_updated <> 0 then
    raise exception 'signed-in direct update into the videos bucket touched % rows', v_updated;
  end if;
end;
$$;

select pg_temp.expect_value(
  $$select count(*)::text from storage.objects
    where id = '11111111-1111-1111-1111-111111111111'$$,
  '1',
  'signed-in owner can still select their own legacy object'
);

reset role;
set local role service_role;

select pg_temp.expect_value(
  $$select count(*)::text from storage.objects
    where id = '11111111-1111-1111-1111-111111111111'$$,
  '1',
  'server read (service role) still works'
);

reset role;

rollback;
