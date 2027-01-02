begin;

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

insert into public.personas (id, user_id, name)
values
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ana'),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee12', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Bia');

select pg_temp.expect_value(
  $$select version::text from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1,"tone":"warm"}'::jsonb, 'owner', null, null, null, 'direct', null)$$,
  '1', 'the first save is version 1');

select pg_temp.expect_value(
  $$select version::text from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1,"tone":"dry"}'::jsonb, 'agent', 'hooks with numbers won',
      array['cccccccc-cccc-cccc-cccc-cccccccccccc']::uuid[], null, 'direct', null)$$,
  '2', 'the next save is version 2');

select pg_temp.expect_value(
  $$select bible->>'tone' from public.personas where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  'dry', 'the persona carries the latest bible');

select pg_temp.expect_value(
  $$select (bible_updated_at = (select created_at from public.persona_bible_versions
      where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11' and version = 2))::text
    from public.personas where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  'true', 'the persona stamp matches the version time');

select pg_temp.expect_value(
  $$select string_agg(version || ':' || author || ':' || coalesce(reason, '-') || ':' || coalesce(cardinality(evidence_post_ids)::text, '-'), ',' order by version)
    from public.persona_bible_versions where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  '1:owner:-:-,2:agent:hooks with numbers won:1', 'each save keeps its author, reason and evidence');

select pg_temp.expect_value(
  $$select (version is null and bible_updated_at is null)::text from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null, 'owner', null, null, null, 'direct', null)$$,
  'true', 'clearing the bible writes no version');

select pg_temp.expect_value(
  $$select (bible is null and bible_updated_at is null)::text from public.personas where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  'true', 'clearing empties the persona bible');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_versions where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  '2', 'clearing keeps the history');

select pg_temp.expect_state(
  $$select * from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null, 'owner', 'why', null, null, 'direct', null)$$,
  'PT400', 'a cleared bible takes no reason');

select pg_temp.expect_state(
  $$select * from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee12', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1}'::jsonb, 'owner', null, null, null, 'direct', null)$$,
  'PT404', 'a persona of another account is refused');

select pg_temp.expect_state(
  $$select * from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1}'::jsonb, 'robot', null, null, null, 'direct', null)$$,
  'PT400', 'an unknown author is refused');

select pg_temp.expect_state(
  $$select * from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '[1]'::jsonb, 'owner', null, null, null, 'direct', null)$$,
  'PT400', 'a non-object bible is refused');

select pg_temp.expect_state(
  $$select * from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1}'::jsonb, 'owner', '', null, null, 'direct', null)$$,
  '23514', 'an empty reason is refused');

select pg_temp.expect_state(
  $$select * from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1}'::jsonb, 'owner', null, array[]::uuid[], null, 'direct', null)$$,
  '23514', 'an empty evidence list is refused');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_versions where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  '2', 'a refused save writes nothing');

select pg_temp.expect_value(
  $$select version::text from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"tone":"dry","version":1}'::jsonb, 'owner', null, null, null, 'direct', null)$$,
  '2', 'saving the newest bible again after a clear answers the newest version');

select pg_temp.expect_value(
  $$select (bible->>'tone' = 'dry' and bible_updated_at is not null)::text
    from public.personas where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  'true', 'that save puts the bible back on the persona with a stamp');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_versions where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  '2', 'saving the newest bible again writes no version');

update public.personas set bible_updated_at = '2026-01-01T00:00:00Z'
where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11';

select pg_temp.expect_value(
  $$select version || ':' || (bible_updated_at = '2026-01-01T00:00:00Z'::timestamptz)::text from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1,"tone":"dry"}'::jsonb, 'agent', null, null, null, 'direct', null)$$,
  '2:true', 'an identical save answers the newest version and its old stamp');

select pg_temp.expect_value(
  $$select (bible_updated_at = '2026-01-01T00:00:00Z'::timestamptz)::text
    from public.personas where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  'true', 'an identical save leaves the persona stamp alone');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_versions where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  '2', 'an identical save writes no version');

select pg_temp.expect_value(
  $$select version::text from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1,"tone":"warm"}'::jsonb, 'owner', null, null, 1, 'rollback', null)$$,
  '3', 'restoring version 1 saves it as version 3');

select pg_temp.expect_value(
  $$select string_agg(version || ':' || coalesce(restored_from::text, '-'), ',' order by version)
    from public.persona_bible_versions where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  '1:-,2:-,3:1', 'only the restore records the version it came from');

select pg_temp.expect_value(
  $$select version::text from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1,"tone":"warm"}'::jsonb, 'owner', null, null, 3, 'rollback', null)$$,
  '4', 'restoring the newest bible still saves a new version');

select pg_temp.expect_value(
  $$select string_agg(version || ':' || coalesce(restored_from::text, '-'), ',' order by version)
    from public.persona_bible_versions where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  '1:-,2:-,3:1,4:3', 'the identical restore records the version it came from');

select pg_temp.expect_value(
  $$select version::text from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1,"tone":"warm"}'::jsonb, 'owner', 'same bible, new reason', null, null, 'direct', null)$$,
  '5', 'an identical save with a reason still saves a new version');

select pg_temp.expect_value(
  $$select reason from public.persona_bible_versions
    where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11' and version = 5$$,
  'same bible, new reason', 'the identical save keeps its reason');

select pg_temp.expect_state(
  $$select * from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1,"tone":"cold"}'::jsonb, 'owner', null, null, 99, 'rollback', null)$$,
  'PT400', 'restoring a version the persona does not have is refused');

select pg_temp.expect_state(
  $$select * from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', null, 'owner', null, null, 1, 'rollback', null)$$,
  'PT400', 'a cleared bible takes no restored version');

select pg_temp.expect_state(
  $$insert into public.persona_bible_versions (persona_id, user_id, version, bible, author, restored_from)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 10, '{"version":1}'::jsonb, 'owner', 0)$$,
  '23514', 'a restored version must be positive');

select pg_temp.expect_state(
  $$insert into public.persona_bible_versions (persona_id, user_id, version, bible, author, restored_from)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 10, '{"version":1}'::jsonb, 'owner', 10)$$,
  '23514', 'a restored version must be older than the new one');

select pg_temp.expect_state(
  $$insert into public.persona_bible_versions (persona_id, user_id, version, bible, author)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 2, '{"version":1}'::jsonb, 'owner')$$,
  '23505', 'a version number is unique per persona');

select pg_temp.expect_value(
  $$select (has_function_privilege('authenticated', 'public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer, text, uuid)', 'execute')
        or has_function_privilege('anon', 'public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer, text, uuid)', 'execute'))::text$$,
  'false', 'browser roles cannot call save_persona_bible');

select pg_temp.expect_value(
  $$select has_function_privilege('service_role', 'public.save_persona_bible(uuid, uuid, jsonb, text, text, uuid[], integer, text, uuid)', 'execute')::text$$,
  'true', 'the service role can call save_persona_bible');

select pg_temp.expect_value(
  $$select (has_table_privilege('authenticated', 'public.persona_bible_versions', 'select')
        and not has_table_privilege('authenticated', 'public.persona_bible_versions', 'insert')
        and not has_table_privilege('authenticated', 'public.persona_bible_versions', 'update')
        and not has_table_privilege('authenticated', 'public.persona_bible_versions', 'delete')
        and not has_table_privilege('anon', 'public.persona_bible_versions', 'select'))::text$$,
  'true', 'authenticated may only select and anon gets nothing');

select pg_temp.expect_value(
  $$select version::text from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1,"tone":"cold"}'::jsonb, 'agent', 'shipped, approved by owner', null, null, 'direct', null)$$,
  '6', 'a direct save by an agent still saves');

select pg_temp.expect_value(
  $$select origin || ':' || reason from public.persona_bible_versions
    where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11' and version = 6$$,
  'direct:shipped, approved by owner', 'a direct save never shows as approved whatever its reason says');

select pg_temp.expect_state(
  $$select * from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1,"tone":"cold"}'::jsonb, 'agent', null, null, null, 'rollback', null)$$,
  'PT400', 'a rollback origin without a restored version is refused');

select pg_temp.expect_state(
  $$select * from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1,"tone":"cold"}'::jsonb, 'agent', null, null, null, 'proposal_owner', null)$$,
  'PT400', 'a proposal origin without its proposal is refused');

select pg_temp.expect_state(
  $$select * from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1,"tone":"cold"}'::jsonb, 'agent', null, null, null, 'direct', gen_random_uuid())$$,
  'PT400', 'a direct save takes no proposal');

select pg_temp.expect_state(
  $$select * from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      '{"version":1,"tone":"cold"}'::jsonb, 'agent', null, null, null, 'approved', null)$$,
  'PT400', 'an unknown origin is refused');

select pg_temp.expect_state(
  $$insert into public.persona_bible_versions (persona_id, user_id, version, bible, author, origin)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 20, '{"version":1}'::jsonb, 'agent', 'proposal_auto')$$,
  '23514', 'a proposal origin must carry its proposal');

select pg_temp.expect_state(
  $$insert into public.persona_bible_versions (persona_id, user_id, version, bible, author, origin)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 20, '{"version":1}'::jsonb, 'owner', 'approved')$$,
  '23514', 'the origin is one of the four server values');

insert into auth.sessions (id, user_id) values
  ('aaaaaaaa-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  ('bbbbbbbb-0000-0000-0000-0000000000b1', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');

set local role authenticated;
set local request.jwt.claim.sub = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
set local request.jwt.claim.session_id = 'bbbbbbbb-0000-0000-0000-0000000000b1';

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_versions$$,
  '0', 'another owner sees none of the versions');

set local request.jwt.claim.sub = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
set local request.jwt.claim.session_id = 'aaaaaaaa-0000-0000-0000-0000000000a1';

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_versions where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  '6', 'the owner sees their versions');

reset role;

select pg_temp.expect_value(
  $$select relrowsecurity::text from pg_class where oid = 'public.persona_bible_versions'::regclass$$,
  'true', 'row level security is on');

do $$
declare
  i integer;
begin
  for i in 1..35 loop
    perform * from public.save_persona_bible(
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee12', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      jsonb_build_object('version', 1, 'tone', 't' || i), 'agent', null, null, null, 'direct', null);
  end loop;
end $$;

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_versions where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee12'$$,
  '30', 'the history keeps at most the newest 30 versions');

select pg_temp.expect_value(
  $$select min(version) || ':' || max(version) from public.persona_bible_versions where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee12'$$,
  '6:35', 'saving past the maximum prunes the oldest versions');

select pg_temp.expect_value(
  $$select origin from public.persona_bible_versions
    where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee12' and version = 35$$,
  'direct', 'the newest version kept its origin');

delete from public.personas where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11';

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_bible_versions where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee11'$$,
  '0', 'deleting the persona deletes its versions');

rollback;
