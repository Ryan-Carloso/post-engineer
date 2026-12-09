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
  ('dddddddd-dddd-dddd-dddd-dddddddddd04', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'New for empty'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd05', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'New for unrestricted'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd06', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Other account');

insert into public.user_api_keys (id, user_id, name, key_hash, key_prefix, persona_ids, approval_mode, revoked_at)
values
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'scoped', 'hash-1', 'pe_live_1...',
    array['dddddddd-dddd-dddd-dddd-dddddddddd01', 'dddddddd-dddd-dddd-dddd-dddddddddd02']::uuid[], 'approval', null),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee02', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'empty', 'hash-2', 'pe_live_2...',
    '{}'::uuid[], 'yolo', null),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee03', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'unrestricted', 'hash-3', 'pe_live_3...',
    null, 'approval', null),
  ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee04', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'revoked', 'hash-4', 'pe_live_4...',
    '{}'::uuid[], 'approval', now());

create function pg_temp.grant_to(p_key text, p_persona text, p_user text = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')
returns void
language sql
as $$
  select public.grant_created_persona_to_api_key(
    p_user::uuid,
    ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee' || p_key)::uuid,
    ('dddddddd-dddd-dddd-dddd-dddddddddd' || p_persona)::uuid);
$$;

select pg_temp.expect_state($$select pg_temp.grant_to('01', '03')$$, 'ok', 'a persona joins a scoped key');
select pg_temp.expect_value(
  $$select cardinality(persona_ids)::text from public.user_api_keys where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01'$$,
  '3', 'the new persona joins the key scope');

select pg_temp.expect_state($$select pg_temp.grant_to('01', '03')$$, 'ok', 'a repeated grant is accepted');
select pg_temp.expect_value(
  $$select cardinality(persona_ids)::text from public.user_api_keys where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01'$$,
  '3', 'a repeated grant does not duplicate the persona');

select pg_temp.expect_state($$select pg_temp.grant_to('02', '04')$$, 'ok', 'a key with no persona yet reaches the new one');
select pg_temp.expect_value(
  $$select array_to_string(persona_ids, ',') from public.user_api_keys where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee02'$$,
  'dddddddd-dddd-dddd-dddd-dddddddddd04', 'a key with no persona yet reaches the new one');

select pg_temp.expect_state($$select pg_temp.grant_to('03', '05')$$, 'ok', 'an unrestricted key is granted');
select pg_temp.expect_value(
  $$select (persona_ids is null)::text from public.user_api_keys where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee03'$$,
  'true', 'an unrestricted key stays unrestricted');

select pg_temp.expect_state($$select pg_temp.grant_to('04', '01')$$, 'PT404', 'a revoked key is refused');
select pg_temp.expect_state($$select pg_temp.grant_to('01', '06')$$, 'PT404', 'a persona of another account is refused');
select pg_temp.expect_state(
  $$select pg_temp.grant_to('01', '01', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')$$,
  'PT404', 'a key of another account is refused');

select pg_temp.expect_value(
  $$select string_agg(role_name || '=' || has_function_privilege(role_name,
      'public.grant_created_persona_to_api_key(uuid, uuid, uuid)', 'execute')::text, ',' order by role_name)
    from unnest(array['anon', 'authenticated', 'service_role']) as role_name$$,
  'anon=false,authenticated=false,service_role=true', 'only the service role may grant');

select pg_temp.expect_value(
  $$select (to_regclass('public.api_key_persona_permissions') is null)::text$$,
  'true', 'the per-persona permission table is gone');

rollback;
