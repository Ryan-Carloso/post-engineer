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

insert into public.personas (id, user_id, name)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Ada');

insert into public.user_api_keys (id, user_id, name, key_hash, key_prefix, approval_mode, persona_ids)
values (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa12',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'agent',
  'hash',
  'pe_live_test...',
  'approval',
  array['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa11']::uuid[]
);

insert into public.schedules (
  id, user_id, persona_id, providers, youtube_account_ids, instagram_account_ids,
  times, linkedin_account_ids, bluesky_account_ids
)
values (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa13',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa11',
  '{}', '{}', '{}', '{}', '{}', '{}'
);

insert into public.scheduled_posts (id, schedule_id, user_id, slot_at, pipeline_status)
values (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa14',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa13',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  now(),
  'prompt'
);

select pg_temp.expect_state(
  $$insert into public.scheduled_posts (schedule_id, user_id, slot_at, pipeline_status) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa13', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now(), 'draft')$$,
  '23514',
  'unknown pipeline status is rejected'
);

insert into public.api_key_persona_permissions (api_key_id, persona_id, scopes)
values (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa12',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa11',
  array['scripts:create', 'videos:upload']
);

select pg_temp.expect_state(
  $$insert into public.api_key_persona_permissions (api_key_id, persona_id, scopes) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa12', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa11', array['admin'])$$,
  '23514',
  'unknown scope is rejected'
);

set local role authenticated;
select pg_temp.expect_state(
  $$select scopes from public.api_key_persona_permissions$$,
  '42501',
  'authenticated cannot read key permissions'
);

reset role;
set local role service_role;
select pg_temp.expect_state(
  $$update public.api_key_persona_permissions set scopes = array['scripts:create','videos:upload','approve','schedule','publish'] where api_key_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa12'$$,
  'ok',
  'service role can write key permissions'
);

rollback;
