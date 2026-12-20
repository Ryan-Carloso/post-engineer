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
values
  ('dddddddd-dddd-dddd-dddd-dddddddddd11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Maya', false),
  ('dddddddd-dddd-dddd-dddd-dddddddddd12', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Other', false);

select pg_temp.expect_state(
  $$select public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd12',
      'default',
      'Pipeline',
      true,
      '[]'::jsonb,
      '[]'::jsonb)$$,
  'PT404', 'a persona of another account is refused');

select pg_temp.expect_value(
  $$select version::text from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd11',
      'default',
      'Pipeline',
      true,
      '[{"id":"ideas","type":"ideas","position":{"x":0,"y":0},"config":{"botRole":"Ideator","tool":"","claimLeaseMinutes":5,"captions":false}},{"id":"review","type": "custom","position":{"x":280,"y":0},"config":{"botRole":"Reviewer","tool":"","claimLeaseMinutes":15,"captions":false}},{"id":"schedule","type":"schedule","position":{"x":560,"y":0},"config":{"botRole":"Publisher","tool":"","claimLeaseMinutes":15,"captions":false}}]'::jsonb,
      '[{"id":"f1","source":"ideas","target":"review","kind":"forward"},{"id":"f2","source":"review","target":"schedule","kind":"forward"}]'::jsonb)$$,
  '1', 'the first save is version 1');

select pg_temp.expect_value(
  $$select node_id from public.enqueue_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd11',
      'default',
      null)$$,
  'ideas', 'a new item waits at the start node');

select pg_temp.expect_value(
  $$select pipeline_version::text from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'$$,
  '1', 'the item keeps the pipeline version it started on');

select pg_temp.expect_value(
  $$select version::text from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd11',
      'default',
      'Pipeline',
      true,
      '[{"id":"ideas","type":"ideas","position":{"x":0,"y":0},"config":{"botRole":"Ideator","tool":"","claimLeaseMinutes":60,"captions":false}},{"id":"review","type": "custom","position":{"x":280,"y":0},"config":{"botRole":"Reviewer","tool":"","claimLeaseMinutes":15,"captions":false}},{"id":"schedule","type":"schedule","position":{"x":560,"y":0},"config":{"botRole":"Publisher","tool":"","claimLeaseMinutes":15,"captions":false}}]'::jsonb,
      '[{"id":"f1","source":"ideas","target":"review","kind":"forward"},{"id":"f2","source":"review","target":"schedule","kind":"forward"}]'::jsonb)$$,
  '2', 'editing the graph stores a new version');

select pg_temp.expect_value(
  $$select (claim_expires_at = timestamptz '2026-06-01 12:05:00+00')::text
    from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd11',
      'default',
      'ideas',
      timestamptz '2026-06-01 12:00:00+00')$$,
  'true', 'the claim lease comes from the version the item started on');

select pg_temp.expect_value(
  $$select count(*)::text from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd11',
      'default',
      'ideas',
      timestamptz '2026-06-01 12:01:00+00')$$,
  '0', 'a second claim during the lease takes nothing');

select pg_temp.expect_value(
  $$select node_id from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd11',
      'default',
      'ideas',
      timestamptz '2026-06-01 12:05:00+00')$$,
  'ideas', 'the same item can be claimed again once the lease has ended');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      (select id from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'),
      '[{"text":"a morning idea"}]'::jsonb,
      timestamptz '2026-06-01 12:06:00+00')$$,
  'review:ready', 'submit moves a claimed item along the forward edge of its own version');

select pg_temp.expect_state(
  $$select public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      (select id from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'),
      '[{"text":"again"}]'::jsonb,
      timestamptz '2026-06-01 12:07:00+00')$$,
  'PT409', 'submit of an item that is not claimed conflicts');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd11',
      'default',
      'review',
      timestamptz '2026-06-01 12:08:00+00')$$,
  'review:claimed', 'the review node claims the item it was handed');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      (select id from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'),
      '[{"text":"one"}]'::jsonb,
      timestamptz '2026-06-01 12:08:30+00')$$,
  'schedule:ready', 'submit walks to the schedule node');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd11',
      'default',
      'schedule',
      timestamptz '2026-06-01 12:25:00+00')$$,
  'schedule:claimed', 'the publisher claims the scheduled item');

select pg_temp.expect_value(
  $$select status from public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      (select id from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'),
      '[{"text":"publish it"}]'::jsonb,
      timestamptz '2026-06-01 12:26:00+00')$$,
  'done', 'submit on the schedule node finishes the item');

delete from public.personas where id = 'dddddddd-dddd-dddd-dddd-dddddddddd11';
select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'$$,
  '0', 'deleting a persona drops its pipeline items');
select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipelines where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'$$,
  '0', 'deleting a persona drops its pipeline versions');

select pg_temp.expect_value(
  $$select has_table_privilege('authenticated', 'public.persona_pipelines', 'select')::text$$,
  'true', 'a session can read its pipeline');
select pg_temp.expect_value(
  $$select has_table_privilege('authenticated', 'public.persona_pipeline_items', 'insert')::text$$,
  'false', 'a session cannot write pipeline items');
select pg_temp.expect_value(
  $$select has_table_privilege('anon', 'public.persona_pipelines', 'select')::text$$,
  'false', 'an anonymous caller cannot read the pipeline');
select pg_temp.expect_value(
  $$select has_function_privilege('authenticated', 'public.claim_next_pipeline_item(uuid, uuid, text, text, timestamptz)', 'execute')::text$$,
  'false', 'a session cannot claim a pipeline item');
select pg_temp.expect_value(
  $$select has_function_privilege('service_role', 'public.claim_next_pipeline_item(uuid, uuid, text, text, timestamptz)', 'execute')::text$$,
  'true', 'the service role can claim a pipeline item');
select pg_temp.expect_value(
  $$select has_function_privilege('service_role', 'public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz, uuid)', 'execute')::text$$,
  'true', 'the service role can submit a pipeline item');
select pg_temp.expect_value(
  $$select relrowsecurity::text from pg_class where oid = 'public.persona_pipelines'::regclass$$,
  'true', 'pipeline row level security stays on');
select pg_temp.expect_value(
  $$select relrowsecurity::text from pg_class where oid = 'public.persona_pipeline_items'::regclass$$,
  'true', 'pipeline item row level security stays on');

rollback;
