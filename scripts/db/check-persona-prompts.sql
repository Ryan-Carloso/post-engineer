-- Behaviour check for 110_persona-prompts.sql.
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

insert into public.user_prompts (id, owner_id, slug, title, body)
values
  ('cccccccc-cccc-cccc-cccc-cccccccccc01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'owner-prompt', 'Owner prompt', 'Body'),
  ('cccccccc-cccc-cccc-cccc-cccccccccc02', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'other-prompt', 'Other prompt', 'Body');

insert into public.personas (id, user_id, name)
values
  ('dddddddd-dddd-dddd-dddd-dddddddddd01', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ana'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd02', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Beto'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd03', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Other');

select pg_temp.expect_value(
  $$select count(*)::text from public.set_prompt_personas(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'cccccccc-cccc-cccc-cccc-cccccccccc01',
      array['dddddddd-dddd-dddd-dddd-dddddddddd01']::uuid[])$$,
  '2', 'the set returns every persona of the owner');
select pg_temp.expect_value(
  $$select linked::text from public.set_prompt_personas(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'cccccccc-cccc-cccc-cccc-cccccccccc01',
      array['dddddddd-dddd-dddd-dddd-dddddddddd01']::uuid[]) where name = 'Ana'$$,
  'true', 'the sent persona is linked');
select pg_temp.expect_value(
  $$select linked::text from public.set_prompt_personas(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'cccccccc-cccc-cccc-cccc-cccccccccc01',
      array['dddddddd-dddd-dddd-dddd-dddddddddd01']::uuid[]) where name = 'Beto'$$,
  'false', 'a persona left out is not linked');
select pg_temp.expect_value(
  $$select count(*)::text from public.persona_prompts where prompt_id = 'cccccccc-cccc-cccc-cccc-cccccccccc01'$$,
  '1', 'one link row was written');

select public.set_prompt_personas(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'cccccccc-cccc-cccc-cccc-cccccccccc01',
  array['dddddddd-dddd-dddd-dddd-dddddddddd01', 'dddddddd-dddd-dddd-dddd-dddddddddd02']::uuid[]);
select pg_temp.expect_value(
  $$select count(*)::text from public.persona_prompts where prompt_id = 'cccccccc-cccc-cccc-cccc-cccccccccc01'$$,
  '2', 'a replaced set keeps both personas');

select public.set_prompt_personas(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'cccccccc-cccc-cccc-cccc-cccccccccc01',
  array['dddddddd-dddd-dddd-dddd-dddddddddd02', 'dddddddd-dddd-dddd-dddd-dddddddddd02']::uuid[]);
select pg_temp.expect_value(
  $$select count(*)::text from public.persona_prompts where prompt_id = 'cccccccc-cccc-cccc-cccc-cccccccccc01'$$,
  '1', 'a repeated persona id counts once');

select public.set_prompt_personas(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'cccccccc-cccc-cccc-cccc-cccccccccc01',
  array[]::uuid[]);
select pg_temp.expect_value(
  $$select count(*)::text from public.persona_prompts where prompt_id = 'cccccccc-cccc-cccc-cccc-cccccccccc01'$$,
  '0', 'an empty set unlinks every persona');

select pg_temp.expect_state(
  $$select public.set_prompt_personas(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'cccccccc-cccc-cccc-cccc-cccccccccc02',
      array[]::uuid[])$$,
  'PT404', 'a prompt of another account is refused');
select pg_temp.expect_state(
  $$select public.set_prompt_personas(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'cccccccc-cccc-cccc-cccc-cccccccccc01',
      array['dddddddd-dddd-dddd-dddd-dddddddddd03']::uuid[])$$,
  'PT400', 'a persona of another account is refused');

insert into public.persona_prompts (persona_id, prompt_id)
values ('dddddddd-dddd-dddd-dddd-dddddddddd01', 'cccccccc-cccc-cccc-cccc-cccccccccc01');
delete from public.personas where id = 'dddddddd-dddd-dddd-dddd-dddddddddd01';
select pg_temp.expect_value(
  $$select count(*)::text from public.persona_prompts where prompt_id = 'cccccccc-cccc-cccc-cccc-cccccccccc01'$$,
  '0', 'deleting a persona drops its links');
insert into public.persona_prompts (persona_id, prompt_id)
values ('dddddddd-dddd-dddd-dddd-dddddddddd02', 'cccccccc-cccc-cccc-cccc-cccccccccc01');
delete from public.user_prompts where id = 'cccccccc-cccc-cccc-cccc-cccccccccc01';
select pg_temp.expect_value(
  $$select count(*)::text from public.persona_prompts where prompt_id = 'cccccccc-cccc-cccc-cccc-cccccccccc01'$$,
  '0', 'deleting a prompt drops its links');

select pg_temp.expect_value(
  $$select has_table_privilege('authenticated', 'public.persona_prompts', 'select')::text$$,
  'false', 'a session cannot read the link table');
select pg_temp.expect_value(
  $$select has_table_privilege('anon', 'public.persona_prompts', 'insert')::text$$,
  'false', 'an anonymous caller cannot write the link table');
select pg_temp.expect_value(
  $$select has_function_privilege('authenticated', 'public.set_prompt_personas(uuid, uuid, uuid[])', 'execute')::text$$,
  'false', 'a session cannot replace the set');
select pg_temp.expect_value(
  $$select has_function_privilege('service_role', 'public.set_prompt_personas(uuid, uuid, uuid[])', 'execute')::text$$,
  'true', 'the service role can replace the set');
select pg_temp.expect_value(
  $$select relrowsecurity::text from pg_class where oid = 'public.persona_prompts'::regclass$$,
  'true', 'row level security stays on');

rollback;
