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
  ('dddddddd-dddd-dddd-dddd-dddddddddd11', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Maya'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd12', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Other');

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
      '[{"id":"ideas","type":"ideas","position":{"x":0,"y":0},"config":{"botRole":"Ideator","tool":"","claimLeaseMinutes":5,"captions":false}},{"id":"approval","type":"human_approval","position":{"x":280,"y":0},"config":{"botRole":"Human","tool":"","claimLeaseMinutes":15,"captions":false,"rejectTargetId":"ideas","maxLoops":3}},{"id":"schedule","type":"schedule","position":{"x":560,"y":0},"config":{"botRole":"Publisher","tool":"","claimLeaseMinutes":15,"captions":false}}]'::jsonb,
      '[{"id":"f1","source":"ideas","target":"approval","kind":"forward"},{"id":"f2","source":"approval","target":"schedule","kind":"forward"},{"id":"r1","source":"approval","target":"ideas","kind":"reject"}]'::jsonb)$$,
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
      '[{"id":"ideas","type":"ideas","position":{"x":0,"y":0},"config":{"botRole":"Ideator","tool":"","claimLeaseMinutes":60,"captions":false}},{"id":"approval","type":"human_approval","position":{"x":280,"y":0},"config":{"botRole":"Human","tool":"","claimLeaseMinutes":15,"captions":false,"rejectTargetId":"ideas","maxLoops":3}},{"id":"schedule","type":"schedule","position":{"x":560,"y":0},"config":{"botRole":"Publisher","tool":"","claimLeaseMinutes":15,"captions":false}}]'::jsonb,
      '[{"id":"f1","source":"ideas","target":"approval","kind":"forward"},{"id":"f2","source":"approval","target":"schedule","kind":"forward"},{"id":"r1","source":"approval","target":"ideas","kind":"reject"}]'::jsonb)$$,
  '2', 'editing the graph stores a new version');

select pg_temp.expect_value(
  $$select (claim_expires_at = timestamptz '2026-06-01 12:05:00+00')::text
    from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd11',
      'default',
      'ideas',
      false,
      timestamptz '2026-06-01 12:00:00+00')$$,
  'true', 'the claim lease comes from the version the item started on');

select pg_temp.expect_value(
  $$select count(*)::text from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd11',
      'default',
      'ideas',
      false,
      timestamptz '2026-06-01 12:01:00+00')$$,
  '0', 'a second claim during the lease takes nothing');

select pg_temp.expect_value(
  $$select node_id from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd11',
      'default',
      'ideas',
      false,
      timestamptz '2026-06-01 12:05:00+00')$$,
  'ideas', 'the same item can be claimed again once the lease has ended');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      (select id from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'),
      '[{"text":"a morning idea"}]'::jsonb,
      timestamptz '2026-06-01 12:06:00+00')$$,
  'approval:ready', 'submit moves a claimed item along the forward edge of its own version');

select pg_temp.expect_state(
  $$select public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      (select id from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'),
      '[{"text":"again"}]'::jsonb,
      timestamptz '2026-06-01 12:07:00+00')$$,
  'PT409', 'submit of an item that is not claimed conflicts');

select pg_temp.expect_value(
  $$select node_id from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd11',
      'default',
      'approval',
      false,
      timestamptz '2026-06-01 12:08:00+00')$$,
  'approval', 'the next node can claim the item');

select pg_temp.expect_value(
  $$select node_id || ':' || status || ':' || loop_count::text from public.reject_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      (select id from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'),
      'cut the intro',
      timestamptz '2026-06-01 12:09:00+00')$$,
  'ideas:ready:1', 'reject sends the item to the reject target and counts one loop');

select pg_temp.expect_value(
  $$select reject_comments->0->>'comment' from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'$$,
  'cut the intro', 'the reject comment is kept on the item');

update public.persona_pipeline_items
set node_id = 'approval', status = 'claimed', claim_expires_at = timestamptz '2026-06-01 13:00:00+00'
where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11';
select public.reject_pipeline_item(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  (select id from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'),
  'still long',
  timestamptz '2026-06-01 12:20:00+00');

update public.persona_pipeline_items
set node_id = 'approval', status = 'claimed', claim_expires_at = timestamptz '2026-06-01 13:00:00+00'
where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11';
select public.reject_pipeline_item(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  (select id from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'),
  'still long',
  timestamptz '2026-06-01 12:21:00+00');

select pg_temp.expect_value(
  $$select loop_count::text from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'$$,
  '3', 'three rejects stay inside the cap');

update public.persona_pipeline_items
set node_id = 'approval', status = 'claimed', claim_expires_at = timestamptz '2026-06-01 13:00:00+00'
where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11';
select pg_temp.expect_value(
  $$select status || ':' || node_id || ':' || loop_count::text from public.reject_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      (select id from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'),
      'past the cap',
      timestamptz '2026-06-01 12:22:00+00')$$,
  'failed:approval:4', 'the reject past the loop cap fails the item and leaves it on the node');

select pg_temp.expect_value(
  $$select count(*)::text from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd11',
      'default',
      'approval',
      false,
      timestamptz '2026-06-01 12:23:00+00')$$,
  '0', 'a failed item is not claimed again');

select pg_temp.expect_state(
  $$select public.reject_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeee99',
      'missing',
      timestamptz '2026-06-01 12:24:00+00')$$,
  'PT404', 'reject of an unknown item is not found');

update public.persona_pipeline_items
set node_id = 'schedule', status = 'claimed', claim_expires_at = timestamptz '2026-06-01 13:00:00+00', loop_count = 0
where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11';
select pg_temp.expect_state(
  $$select public.reject_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      (select id from public.persona_pipeline_items where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd11'),
      'no target',
      timestamptz '2026-06-01 12:25:00+00')$$,
  'PT400', 'reject on a node without a reject edge is refused');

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
  $$select has_function_privilege('authenticated', 'public.claim_next_pipeline_item(uuid, uuid, text, text, boolean, timestamptz)', 'execute')::text$$,
  'false', 'a session cannot claim a pipeline item');
select pg_temp.expect_value(
  $$select has_function_privilege('service_role', 'public.claim_next_pipeline_item(uuid, uuid, text, text, boolean, timestamptz)', 'execute')::text$$,
  'true', 'the service role can claim a pipeline item');
select pg_temp.expect_value(
  $$select has_function_privilege('service_role', 'public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz, boolean, uuid)', 'execute')::text$$,
  'true', 'the service role can submit a pipeline item');
select pg_temp.expect_value(
  $$select has_function_privilege('service_role', 'public.reject_pipeline_item(uuid, uuid, text, timestamptz, boolean, uuid)', 'execute')::text$$,
  'true', 'the service role can reject a pipeline item');
select pg_temp.expect_value(
  $$select relrowsecurity::text from pg_class where oid = 'public.persona_pipelines'::regclass$$,
  'true', 'pipeline row level security stays on');
select pg_temp.expect_value(
  $$select relrowsecurity::text from pg_class where oid = 'public.persona_pipeline_items'::regclass$$,
  'true', 'pipeline item row level security stays on');

rollback;
