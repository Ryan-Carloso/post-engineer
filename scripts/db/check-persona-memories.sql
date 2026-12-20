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

insert into public.personas (id, user_id, name, is_real_person)
values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ana', false);

select pg_temp.expect_state(
  $$insert into public.persona_memories (persona_id, user_id, kind, content, source)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'learning', 'Hooks with a number win', 'claude-code')$$,
  'ok', 'a valid memory is stored');

select pg_temp.expect_value(
  $$select pinned::text from public.persona_memories where source = 'claude-code'$$,
  'false', 'pinned defaults to false');

select pg_temp.expect_state(
  $$insert into public.persona_memories (persona_id, user_id, kind, content, source)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'rumor', 'x', 'web')$$,
  '23514', 'an unknown kind is rejected');

select pg_temp.expect_state(
  $$insert into public.persona_memories (persona_id, user_id, kind, content, source)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'note', '', 'web')$$,
  '23514', 'empty content is rejected');

select pg_temp.expect_state(
  $$insert into public.persona_memories (persona_id, user_id, kind, content, source)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'note', repeat('a', 1001), 'web')$$,
  '23514', 'content over 1000 characters is rejected');

select pg_temp.expect_state(
  $$insert into public.persona_memories (persona_id, user_id, kind, content, source)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'note', 'x', repeat('s', 61))$$,
  '23514', 'a source over 60 characters is rejected');

select pg_temp.expect_state(
  $$insert into public.persona_memories (persona_id, user_id, kind, content, source)
    values ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeee99', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'note', 'x', 'web')$$,
  '23503', 'an unknown persona is rejected');

select pg_temp.expect_value(
  $$select (has_table_privilege('anon', 'public.persona_memories', 'select')
        or has_table_privilege('authenticated', 'public.persona_memories', 'select')
        or has_table_privilege('authenticated', 'public.persona_memories', 'insert'))::text$$,
  'false', 'anon and authenticated have no table privileges');

select pg_temp.expect_value(
  $$select relrowsecurity::text from pg_class where oid = 'public.persona_memories'::regclass$$,
  'true', 'row level security is on');

delete from public.personas where id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01';

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_memories where persona_id = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee01'$$,
  '0', 'deleting the persona deletes its memories');

rollback;
