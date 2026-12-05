-- Behaviour check for 111_api-key-created-persona-grant.sql.
-- Run as a superuser after the migration chain, on a database whose
-- anon/authenticated/service_role roles exist (same fixture as
-- check-core-tables-rls.sql). Rolls the fixture back. Exits non-zero when an
-- assertion fails.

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
  ('dddddddd-dddd-dddd-dddd-dddddddddd01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ana'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd02', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Beto'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd03', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'New for scoped'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd04', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'New for mixed'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd05', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'New for empty'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd06', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'New for unrestricted'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd07', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Other account');

insert into public.user_api_keys (id, user_id, name, key_hash, key_prefix, persona_ids, approval_mode, revoked_at)
values
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'same', 'hash-1', 'pe_live_1...',
    array['dddddddd-dddd-dddd-dddd-dddddddddd01', 'dddddddd-dddd-dddd-dddd-dddddddddd02']::uuid[], 'approval', null),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee02', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'mixed', 'hash-2', 'pe_live_2...',
    array['dddddddd-dddd-dddd-dddd-dddddddddd01', 'dddddddd-dddd-dddd-dddd-dddddddddd02']::uuid[], 'approval', null),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee03', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'empty', 'hash-3', 'pe_live_3...',
    '{}'::uuid[], 'approval', null),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee04', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'unrestricted', 'hash-4', 'pe_live_4...',
    null, 'approval', null),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee05', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'revoked', 'hash-5', 'pe_live_5...',
    '{}'::uuid[], 'approval', now());

insert into public.api_key_persona_permissions (api_key_id, persona_id, scopes)
values
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01', 'dddddddd-dddd-dddd-dddd-dddddddddd01', array['scripts:create', 'videos:upload', 'schedule']),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01', 'dddddddd-dddd-dddd-dddd-dddddddddd02', array['scripts:create', 'videos:upload', 'schedule']),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee02', 'dddddddd-dddd-dddd-dddd-dddddddddd01', array['scripts:create', 'videos:upload', 'publish']),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee02', 'dddddddd-dddd-dddd-dddd-dddddddddd02', array['scripts:create']),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee04', 'dddddddd-dddd-dddd-dddd-dddddddddd01', array['approve']);

create function pg_temp.grant_to(p_key text, p_persona text)
returns text
language sql
as $$
  select array_to_string(array(select unnest(public.grant_created_persona_to_api_key(
    'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee' || p_key)::uuid,
    ('dddddddd-dddd-dddd-dddd-dddddddddd' || p_persona)::uuid)) as scope order by scope), ',');
$$;

select pg_temp.expect_value($$select pg_temp.grant_to('01', '03')$$,
  'schedule,scripts:create,videos:upload', 'equal permissions are copied');
select pg_temp.expect_value($$select pg_temp.grant_to('01', '03')$$,
  'schedule,scripts:create,videos:upload', 'a repeated grant gives the same permissions');
select pg_temp.expect_value(
  $$select cardinality(persona_ids)::text from public.user_api_keys where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01'$$,
  '3', 'the new persona joins the key scope once');
select pg_temp.expect_value(
  $$select array_length(scopes, 1)::text from public.api_key_persona_permissions
    where api_key_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01' and persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd03'$$,
  '3', 'the permission row is stored');

select pg_temp.expect_value($$select pg_temp.grant_to('02', '04')$$,
  'scripts:create', 'differing permissions copy only what every persona holds');

select pg_temp.expect_value($$select pg_temp.grant_to('03', '05')$$,
  '', 'a key with no persona yet gets no permissions');
select pg_temp.expect_value(
  $$select array_to_string(persona_ids, ',') from public.user_api_keys where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee03'$$,
  'dddddddd-dddd-dddd-dddd-dddddddddd05', 'a key with no persona yet reaches the new one');

select pg_temp.expect_value($$select pg_temp.grant_to('04', '06')$$,
  'approve', 'an unrestricted key copies its permissions');
select pg_temp.expect_value(
  $$select (persona_ids is null)::text from public.user_api_keys where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee04'$$,
  'true', 'an unrestricted key stays unrestricted');

select pg_temp.expect_state($$select pg_temp.grant_to('05', '03')$$, 'PT404', 'a revoked key is refused');
select pg_temp.expect_state($$select pg_temp.grant_to('01', '07')$$, 'PT404', 'a persona of another account is refused');
select pg_temp.expect_state(
  $$select public.grant_created_persona_to_api_key(
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01',
      'dddddddd-dddd-dddd-dddd-dddddddddd07')$$,
  'PT404', 'a key of another account is refused');

select pg_temp.expect_value(
  $$select string_agg(role_name || '=' || has_function_privilege(role_name,
      'public.grant_created_persona_to_api_key(uuid, uuid, uuid)', 'execute')::text, ',' order by role_name)
    from unnest(array['anon', 'authenticated', 'service_role']) as role_name$$,
  'anon=false,authenticated=false,service_role=true', 'only the service role may grant');

rollback;
