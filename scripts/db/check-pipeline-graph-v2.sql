\o /dev/null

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

create function pg_temp.morning_v1() returns jsonb
language sql immutable
as $$
  select '{
    "nodes": [
      {"id": "ideas", "type": "ideas", "position": {"x": 0, "y": 0},
       "config": {"botRole": "Ideator", "tool": "", "claimLeaseMinutes": 60, "captions": false}},
      {"id": "review", "type": "custom", "position": {"x": 280, "y": 0},
       "config": {"botRole": "Reviewer", "tool": "", "claimLeaseMinutes": 15, "captions": false}},
      {"id": "schedule", "type": "schedule", "position": {"x": 560, "y": 0},
       "config": {"botRole": "Publisher", "tool": "", "claimLeaseMinutes": 15, "captions": false}}
    ],
    "edges": [
      {"id": "f1", "source": "ideas", "target": "review", "kind": "forward"},
      {"id": "f2", "source": "review", "target": "schedule", "kind": "forward"}
    ]
  }'::jsonb;
$$;

create function pg_temp.morning_v2() returns jsonb
language sql immutable
as $$
  select '{
    "nodes": [
      {"id": "ideas", "type": "ideas", "position": {"x": 0, "y": 0},
       "config": {"botRole": "Ideator", "tool": "", "claimLeaseMinutes": 5, "captions": false}},
      {"id": "review", "type": "custom", "position": {"x": 280, "y": 0},
       "config": {"botRole": "Reviewer", "tool": "", "claimLeaseMinutes": 15, "captions": false}},
      {"id": "cut", "type": "custom", "position": {"x": 560, "y": 0},
       "config": {"botRole": "Editor", "tool": "", "claimLeaseMinutes": 15, "captions": true, "label": "Cut"}},
      {"id": "final", "type": "custom", "position": {"x": 840, "y": 0},
       "config": {"botRole": "Reviewer", "tool": "", "claimLeaseMinutes": 15, "captions": false}},
      {"id": "schedule", "type": "schedule", "position": {"x": 1120, "y": 0},
       "config": {"botRole": "Publisher", "tool": "", "claimLeaseMinutes": 15, "captions": false}}
    ],
    "edges": [
      {"id": "f1", "source": "ideas", "target": "review", "kind": "forward"},
      {"id": "f2", "source": "review", "target": "cut", "kind": "forward"},
      {"id": "f3", "source": "cut", "target": "final", "kind": "forward"},
      {"id": "f4", "source": "final", "target": "schedule", "kind": "forward"}
    ]
  }'::jsonb;
$$;

create function pg_temp.evening_v1() returns jsonb
language sql immutable
as $$
  select '{
    "nodes": [
      {"id": "pick", "type": "ideas", "position": {"x": 0, "y": 0},
       "config": {"botRole": "Ideator", "tool": "", "claimLeaseMinutes": 5, "captions": false}},
      {"id": "plan", "type": "custom", "position": {"x": 280, "y": 0},
       "config": {"botRole": "Reviewer", "tool": "", "claimLeaseMinutes": 15, "captions": false}},
      {"id": "schedule", "type": "schedule", "position": {"x": 560, "y": 0},
       "config": {"botRole": "Publisher", "tool": "", "claimLeaseMinutes": 15, "captions": false}}
    ],
    "edges": [
      {"id": "f1", "source": "pick", "target": "plan", "kind": "forward"},
      {"id": "f2", "source": "plan", "target": "schedule", "kind": "forward"}
    ]
  }'::jsonb;
$$;

create function pg_temp.item_id(p_persona uuid, p_slug text, p_node text, p_status text) returns uuid
language sql stable
as $$
  select item.id
  from public.persona_pipeline_items as item
  join public.persona_pipelines as pipeline on pipeline.id = item.pipeline_id
  where item.persona_id = p_persona
    and pipeline.slug = p_slug
    and item.node_id = p_node
    and item.status = p_status
  order by item.created_at asc, item.id asc
  limit 1;
$$;

create function pg_temp.parent_id() returns uuid
language sql stable
as $$
  select pg_temp.item_id('dddddddd-dddd-dddd-dddd-dddddddddd21', 'morning', 'ideas', 'done');
$$;

create function pg_temp.evening_item() returns uuid
language sql stable
as $$
  select item.id
  from public.persona_pipeline_items as item
  join public.persona_pipelines as pipeline on pipeline.id = item.pipeline_id
  where item.persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd21'
    and pipeline.slug = 'evening'
  limit 1;
$$;

create function pg_temp.child_id(p_text text) returns uuid
language sql stable
as $$
  select item.id
  from public.persona_pipeline_items as item
  where item.parent_item_id = pg_temp.parent_id()
    and item.output->>'text' = p_text
  limit 1;
$$;

insert into public.personas (id, user_id, name, is_real_person)
values
  ('dddddddd-dddd-dddd-dddd-dddddddddd21', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Maya', false),
  ('dddddddd-dddd-dddd-dddd-dddddddddd22', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'Other', false),
  ('dddddddd-dddd-dddd-dddd-dddddddddd23', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Nia', false),
  ('dddddddd-dddd-dddd-dddd-dddddddddd24', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Nina', false);

select pg_temp.expect_value(
  $$select version::text || ':' || slug || ':' || name || ':' || is_default::text
    from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd24',
      null,
      null,
      null,
      pg_temp.morning_v1()->'nodes',
      pg_temp.morning_v1()->'edges')$$,
  '1:default:Pipeline:true',
  'the first save of a persona without a slug creates the default pipeline the canvas reads');

select pg_temp.expect_value(
  $$select version::text || ':' || slug || ':' || name || ':' || is_default::text
    from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'morning',
      'Morning run',
      null,
      pg_temp.morning_v1()->'nodes',
      pg_temp.morning_v1()->'edges')$$,
  '1:morning:Morning run:true', 'the first pipeline of a persona is version 1 and its default');

select pg_temp.expect_value(
  $$select version::text || ':' || is_default::text
    from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'morning',
      'Morning run',
      true,
      pg_temp.morning_v2()->'nodes',
      pg_temp.morning_v2()->'edges')$$,
  '2:true', 'editing the same slug stores version 2');

select pg_temp.expect_value(
  $$select version::text || ':' || is_default::text
    from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'evening',
      'Evening run',
      false,
      pg_temp.evening_v1()->'nodes',
      pg_temp.evening_v1()->'edges')$$,
  '1:false', 'a second pipeline of the same persona starts at version 1');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipelines where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd21'$$,
  '3', 'two slugs of one persona live in three rows');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd21' and is_default$$,
  '1', 'a persona keeps exactly one default pipeline');

select pg_temp.expect_value(
  $$select pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'public.persona_pipelines'::regclass and conname = 'persona_pipelines_persona_slug_version_key'$$,
  'UNIQUE (persona_id, slug, version)', 'versions count per persona and slug');

select pg_temp.expect_value(
  $$select count(*)::text from pg_constraint
    where conrelid = 'public.persona_pipelines'::regclass and conname = 'persona_pipelines_persona_version_key'$$,
  '0', 'the one-pipeline-per-persona unique is gone');

select pg_temp.expect_value(
  $$select pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'public.persona_pipelines'::regclass and conname = 'persona_pipelines_slug_check'$$,
  'CHECK ((slug ~ ''^[a-z0-9][a-z0-9-]{0,47}$''::text))', 'the slug alphabet is the contract one');

select pg_temp.expect_state(
  $$insert into public.persona_pipelines (user_id, persona_id, slug, name, is_default, version, nodes, edges)
    values (
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'third', 'Third', true, 1, '[]'::jsonb, '[]'::jsonb)$$,
  '23505', 'a second default pipeline of one persona is refused');

select pg_temp.expect_state(
  $$select public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'Morning',
      'Morning run',
      null,
      pg_temp.morning_v1()->'nodes',
      pg_temp.morning_v1()->'edges')$$,
  'PT400', 'a slug outside the alphabet is refused');

select pg_temp.expect_value(
  $$select is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'persona_pipeline_items' and column_name = 'pipeline_id'$$,
  'NO', 'every pipeline item carries its pipeline');

select pg_temp.expect_value(
  $$select is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'persona_pipeline_items' and column_name = 'parent_item_id'$$,
  'YES', 'only a fan-out child carries a parent');

select pg_temp.expect_value(
  $$select pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'public.persona_pipeline_items'::regclass
      and conname = 'persona_pipeline_items_pipeline_id_fkey'$$,
  'FOREIGN KEY (pipeline_id, persona_id, user_id) REFERENCES persona_pipelines(id, persona_id, user_id) ON DELETE CASCADE',
  'an item is dropped with the pipeline it points at');

select pg_temp.expect_value(
  $$select node_id || ':' || status || ':' || (parent_item_id is null)::text
    from public.enqueue_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'evening',
      null)$$,
  'pick:ready:true', 'an evening item starts on the evening start node with no parent');

select pg_temp.expect_value(
  $$select count(*)::text from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'morning',
      'pick',
      timestamptz '2026-06-01 12:00:00+00')$$,
  '0', 'a claim on one pipeline never takes another pipeline item');

select pg_temp.expect_value(
  $$select node_id from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'evening',
      'pick',
      timestamptz '2026-06-01 12:00:00+00')$$,
  'pick', 'the evening pipeline claims its own item');

select pg_temp.expect_value(
  $$select node_id || ':' || status || ':' || pipeline_version::text || ':' || (
      pipeline_id = (
        select id from public.persona_pipelines
        where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd21' and slug = 'morning'
        order by version desc limit 1
      ))::text
    from public.enqueue_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'morning',
      null)$$,
  'ideas:ready:2:true', 'a morning item starts on the newest version of its pipeline');

select pg_temp.expect_value(
  $$select node_id || ':' || status || ':' || (claim_expires_at = timestamptz '2026-06-01 12:05:00+00')::text
    from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'morning',
      'ideas',
      timestamptz '2026-06-01 12:00:00+00')$$,
  'ideas:claimed:true', 'the claim lease comes from the version the item started on');

select pg_temp.expect_value(
  $$select count(*)::text from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'morning',
      'ideas',
      timestamptz '2026-06-01 12:01:00+00')$$,
  '0', 'a second claim during the lease takes nothing');

select pg_temp.expect_value(
  $$select node_id from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'morning',
      'ideas',
      timestamptz '2026-06-01 12:05:00+00')$$,
  'ideas', 'the same item is claimed again once the lease has ended');

select pg_temp.expect_value(
  $$select count(*)::text from public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.item_id('dddddddd-dddd-dddd-dddd-dddddddddd21', 'morning', 'ideas', 'claimed'),
      '[{"text":"one"},{"text":"two"},{"text":"three"}]'::jsonb,
      timestamptz '2026-06-01 12:06:00+00')$$,
  '4', 'the fan-out returns the parent and its three children');

select pg_temp.expect_value(
  $$select status || ':' || (parent_item_id is null)::text || ':' || jsonb_array_length(output->'items')::text
    from public.persona_pipeline_items where id = pg_temp.parent_id()$$,
  'done:true:3', 'the parent finishes holding the payloads it fanned out');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipeline_items
    where parent_item_id = pg_temp.parent_id() and node_id = 'review' and status = 'ready'$$,
  '3', 'the children wait on the next node of the graph');

select pg_temp.expect_value(
  $$select string_agg(output->>'text', ',' order by output->>'text') from public.persona_pipeline_items
    where parent_item_id = pg_temp.parent_id()$$,
  'one,three,two', 'each child carries its own payload');

select pg_temp.expect_value(
  $$select count(*)::text
    from public.persona_pipeline_items as item
    join public.persona_pipelines as pipeline on pipeline.id = item.pipeline_id
    where item.parent_item_id = pg_temp.parent_id()
      and pipeline.slug = 'morning'
      and item.pipeline_version = 2$$,
  '3', 'the children keep the pipeline and the graph version of their parent');

select pg_temp.expect_value(
  $$select total::text from public.pipeline_item_counts(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'morning')
    where node_id = 'review' and status = 'ready'$$,
  '3', 'counts answer for one pipeline');

select pg_temp.expect_value(
  $$select (oldest_ready_at is not null)::text
    from public.pipeline_item_counts(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'morning')
    where node_id = 'review' and status = 'ready'$$,
  'true', 'the queue aggregate carries the oldest ready item of the pipeline');

select pg_temp.expect_value(
  $$select node_id || ':' || status || ':' || total::text from public.pipeline_item_counts(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'evening')$$,
  'pick:claimed:1', 'the other pipeline of the persona counts its own queue only');

select pg_temp.expect_value(
  $$select count(*)::text from public.pipeline_item_counts(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'never-saved')$$,
  '0', 'a slug that was never saved answers nothing instead of raising');

update public.persona_pipeline_items
set node_id = 'cut'
where id = pg_temp.child_id('one');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'morning',
      'cut',
      timestamptz '2026-06-01 12:12:00+00')$$,
  'cut:claimed', 'the cut node claims the item it was handed');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.child_id('one'),
      '[{"text":"one"}]'::jsonb,
      timestamptz '2026-06-01 12:12:30+00')$$,
  'final:ready', 'submit hands the item to the next step');

update public.persona_pipelines
set is_default = false
where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd21' and slug = 'morning';

update public.persona_pipelines
set is_default = true
where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd21' and slug = 'evening' and version = 1;

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'morning',
      'final',
      timestamptz '2026-06-01 12:14:00+00')$$,
  'final:claimed', 'the final node claims the item it was handed');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.child_id('one'),
      '[{"text":"one"}]'::jsonb,
      timestamptz '2026-06-01 12:14:30+00')$$,
  'schedule:ready', 'a submit walks the graph version of its item, not the persona default');

update public.persona_pipelines
set is_default = false
where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd21' and slug = 'evening';

update public.persona_pipelines
set is_default = true
where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd21' and slug = 'morning' and version = 2;

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'morning',
      'schedule',
      timestamptz '2026-06-01 12:16:00+00')$$,
  'schedule:claimed', 'the schedule node claims the item it was handed');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.child_id('one'),
      '[{"text":"one"}]'::jsonb,
      timestamptz '2026-06-01 12:16:30+00')$$,
  'schedule:done', 'submit on the schedule node finishes the item');

select pg_temp.expect_state(
  $$select public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.child_id('one'),
      '[{"text":"again"}]'::jsonb,
      timestamptz '2026-06-01 12:16:00+00')$$,
  'PT409', 'submit of an item that is not claimed conflicts');

select pg_temp.expect_state(
  $$select public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.child_id('three'),
      '[]'::jsonb,
      timestamptz '2026-06-01 12:16:00+00')$$,
  'PT400', 'an empty payload list is refused');

select pg_temp.expect_state(
  $$select public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.child_id('three'),
      '[{"text":"1"},{"text":"2"},{"text":"3"},{"text":"4"},{"text":"5"},{"text":"6"},{"text":"7"},{"text":"8"},{"text":"9"},{"text":"10"},{"text":"11"}]'::jsonb,
      timestamptz '2026-06-01 12:16:00+00')$$,
  'PT400', 'eleven payloads are refused');

select pg_temp.expect_state(
  $$select public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.child_id('three'),
      '{"text":"one"}'::jsonb,
      timestamptz '2026-06-01 12:16:00+00')$$,
  'PT400', 'a single payload object is not a list');

select pg_temp.expect_state(
  $$select public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.child_id('three'),
      '[1]'::jsonb,
      timestamptz '2026-06-01 12:16:00+00')$$,
  'PT400', 'a payload list of non-objects is refused');

select pg_temp.expect_state(
  $$select public.enqueue_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'never-saved',
      null)$$,
  'PT404', 'enqueue into a slug that was never saved is not found');

select pg_temp.expect_state(
  $$select public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'never-saved',
      'ideas',
      timestamptz '2026-06-01 12:17:00+00')$$,
  'PT404', 'a claim on a slug that was never saved is not found');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.evening_item(),
      '[{"text":"pick something"}]'::jsonb,
      timestamptz '2026-06-01 12:04:00+00')$$,
  'plan:ready', 'a single payload moves the claimed item along its forward edge');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'evening',
      'plan',
      timestamptz '2026-06-01 12:05:00+00')$$,
  'plan:claimed', 'the next node of the same pipeline claims the item it was handed');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.evening_item(),
      '[{"text":"planned"}]'::jsonb,
      timestamptz '2026-06-01 12:06:00+00')$$,
  'schedule:ready', 'submit hands the evening item to the schedule node');

update public.persona_pipeline_items
set status = 'claimed', claim_expires_at = timestamptz '2026-06-01 13:00:00+00'
where id = pg_temp.evening_item();

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.evening_item(),
      '[{"text":"one"}]'::jsonb,
      timestamptz '2026-06-01 12:20:00+00')$$,
  'schedule:done', 'submit on the schedule node finishes the item');

update public.persona_pipeline_items
set node_id = 'schedule', status = 'claimed', claim_expires_at = timestamptz '2026-06-01 13:00:00+00'
where id = pg_temp.evening_item();

select pg_temp.expect_state(
  $$select public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.evening_item(),
      '[{"text":"a"},{"text":"b"}]'::jsonb,
      timestamptz '2026-06-01 12:21:00+00')$$,
  'PT400', 'a fan-out past the schedule node is refused');

select pg_temp.expect_value(
  $$select version::text || ':' || is_default::text
    from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'evening',
      'Evening run',
      true,
      pg_temp.evening_v1()->'nodes',
      pg_temp.evening_v1()->'edges')$$,
  '2:true', 'the evening pipeline becomes the default');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd21' and is_default$$,
  '1', 'moving the default leaves one default row');

select pg_temp.expect_value(
  $$select slug from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd21' and is_default$$,
  'evening', 'the newest version of the named pipeline carries the default');

select pg_temp.expect_value(
  $$select version::text || ':' || is_default::text
    from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd21',
      'morning',
      'Morning run',
      true,
      pg_temp.morning_v2()->'nodes',
      pg_temp.morning_v2()->'edges')$$,
  '3:true', 'the default moves back on the next version of the other slug');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd21' and is_default$$,
  '1', 'a persona never ends up with two defaults');

select pg_temp.expect_value(
  $$select version::text || ':' || is_default::text
    from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd23',
      'default',
      'First run',
      false,
      pg_temp.morning_v1()->'nodes',
      pg_temp.morning_v1()->'edges')$$,
  '1:true', 'the first pipeline of a persona is the default even when the caller says no');

select pg_temp.expect_value(
  $$select version::text || ':' || is_default::text
    from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd23',
      'promo',
      'Promo run',
      true,
      pg_temp.morning_v1()->'nodes',
      pg_temp.morning_v1()->'edges')$$,
  '1:true', 'the promo pipeline takes the default of the persona');

select pg_temp.expect_value(
  $$select slug from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd23' and is_default$$,
  'promo', 'the persona default is the promo pipeline, not the default slug');

select pg_temp.expect_value(
  $$select slug || ':' || name || ':' || version::text || ':' || is_default::text
    from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd23',
      null,
      null,
      null,
      pg_temp.morning_v1()->'nodes',
      pg_temp.morning_v1()->'edges')$$,
  'promo:Promo run:2:true',
  'a save without a slug, a name or a default keeps all three of the default pipeline');

select pg_temp.expect_value(
  $$select version::text || ':' || name || ':' || is_default::text
    from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd23',
      'default',
      null,
      null,
      pg_temp.morning_v1()->'nodes',
      pg_temp.morning_v1()->'edges')$$,
  '2:First run:false', 'a save without a name or a default keeps the name and does not steal the default');

select pg_temp.expect_value(
  $$select slug || ':' || name || ':' || is_default::text
    from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd23',
      'second',
      null,
      null,
      pg_temp.morning_v1()->'nodes',
      pg_temp.morning_v1()->'edges')$$,
  'second:Pipeline:false', 'a new pipeline without a name or a default gets the fallbacks');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd23' and is_default$$,
  '1', 'the new pipeline did not become a second default');

select pg_temp.expect_value(
  $$select node_id || ':' || status || ':' || (
      pipeline_id = (
        select id from public.persona_pipelines
        where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd23' and slug = 'promo'
        order by version desc limit 1
      ))::text
    from public.enqueue_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd23',
      null,
      null)$$,
  'ideas:ready:true', 'an enqueue without a slug lands on the default pipeline');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd23',
      null,
      'ideas',
      timestamptz '2026-06-01 12:30:00+00')$$,
  'ideas:claimed', 'a claim without a slug takes the default pipeline item');

select pg_temp.expect_value(
  $$select node_id || ':' || status || ':' || total::text from public.pipeline_item_counts(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd23',
      null)$$,
  'ideas:claimed:1', 'counts without a slug count the default pipeline');

select pg_temp.expect_value(
  $$select pipeline.slug || ':' || item.status
    from public.enqueue_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd23',
      '   ',
      null) as item
    join public.persona_pipelines as pipeline on pipeline.id = item.pipeline_id$$,
  'promo:ready', 'a blank slug reads as no slug');

select pg_temp.expect_value(
  $$select pipeline.slug
    from public.enqueue_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd23',
      'default',
      null) as item
    join public.persona_pipelines as pipeline on pipeline.id = item.pipeline_id$$,
  'default', 'an explicit slug still wins over the default pipeline');

select pg_temp.expect_value(
  $$select count(*)::text
    from pg_proc as proc
    join pg_namespace as namespace on namespace.oid = proc.pronamespace
    where namespace.nspname = 'public'
      and proc.proname in (
        'save_persona_pipeline', 'enqueue_pipeline_item', 'claim_next_pipeline_item',
        'submit_pipeline_item', 'pipeline_item_counts')$$,
  '5', 'each pipeline RPC exists once, with no older overload left');

select pg_temp.expect_value(
  $$select count(*)::text
    from pg_proc as proc
    join pg_namespace as namespace on namespace.oid = proc.pronamespace
    where namespace.nspname = 'public'
      and proc.proname in (
        'save_persona_pipeline', 'enqueue_pipeline_item', 'claim_next_pipeline_item',
        'submit_pipeline_item', 'pipeline_item_counts')
      and has_function_privilege('service_role', proc.oid, 'execute')$$,
  '5', 'the service role executes every pipeline RPC');

select pg_temp.expect_value(
  $$select count(*)::text
    from pg_proc as proc
    join pg_namespace as namespace on namespace.oid = proc.pronamespace
    where namespace.nspname = 'public'
      and proc.proname in (
        'save_persona_pipeline', 'enqueue_pipeline_item', 'claim_next_pipeline_item',
        'submit_pipeline_item', 'pipeline_item_counts')
      and (
        has_function_privilege('anon', proc.oid, 'execute')
        or has_function_privilege('authenticated', proc.oid, 'execute')
      )$$,
  '0', 'no session role can execute a pipeline RPC');

select pg_temp.expect_value(
  $$select count(*)::text
    from pg_proc as proc
    join pg_namespace as namespace on namespace.oid = proc.pronamespace
    where namespace.nspname = 'public'
      and proc.proname in ('reject_pipeline_item', 'decide_pipeline_item', 'list_gate_items', 'pipeline_graph_has_gate')$$,
  '0', 'no approval RPC is left');

select pg_temp.expect_value(
  $$select relrowsecurity::text from pg_class where oid = 'public.persona_pipelines'::regclass$$,
  'true', 'pipeline row level security stays on');

select pg_temp.expect_value(
  $$select relrowsecurity::text from pg_class where oid = 'public.persona_pipeline_items'::regclass$$,
  'true', 'pipeline item row level security stays on');

select pg_temp.expect_value(
  $$select has_table_privilege('authenticated', 'public.persona_pipelines', 'select')::text$$,
  'true', 'a session can read its pipeline');

select pg_temp.expect_value(
  $$select has_table_privilege('authenticated', 'public.persona_pipeline_items', 'insert')::text$$,
  'false', 'a session cannot write pipeline items');

select pg_temp.expect_value(
  $$select version::text from public.save_persona_pipeline(
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      'dddddddd-dddd-dddd-dddd-dddddddddd22',
      'default',
      'Pipeline',
      true,
      pg_temp.morning_v1()->'nodes',
      pg_temp.morning_v1()->'edges')$$,
  '1', 'another account saves its own pipeline');

select pg_temp.expect_state(
  $$select public.enqueue_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd22',
      'default',
      null)$$,
  'PT404', 'a slug of another account is not found');

select pg_temp.expect_value(
  $$select node_id from public.enqueue_pipeline_item(
      'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      'dddddddd-dddd-dddd-dddd-dddddddddd22',
      'default',
      null)$$,
  'ideas', 'the other account reaches its own pipeline');

delete from public.persona_pipelines where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd22';

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipeline_items
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd22'$$,
  '0', 'deleting a pipeline row drops the items that point at it');

create temp table orphan_children as
select item.id
from public.persona_pipeline_items as item
where item.parent_item_id = pg_temp.parent_id();

delete from public.persona_pipeline_items where id = pg_temp.parent_id();

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipeline_items
    where id in (select id from orphan_children)$$,
  '3', 'deleting a parent item keeps the children it fanned out');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipeline_items
    where id in (select id from orphan_children) and parent_item_id is null$$,
  '3', 'an orphaned child loses the parent trail, never the row');

delete from public.personas where id = 'dddddddd-dddd-dddd-dddd-dddddddddd21';

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipeline_items
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd21'$$,
  '0', 'deleting a persona drops its pipeline items');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd21'$$,
  '0', 'deleting a persona drops its pipelines');


insert into public.personas (id, user_id, name, is_real_person)
values
  ('dddddddd-dddd-dddd-dddd-dddddddddd25', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Fenced', false),
  ('dddddddd-dddd-dddd-dddd-dddddddddd26', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Versions', false);

select pg_temp.expect_value(
  $$select slug || ':' || is_default::text from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd25',
      'videos', 'Videos', true,
      pg_temp.morning_v1()->'nodes', pg_temp.morning_v1()->'edges')$$,
  'videos:true', 'the videos pipeline becomes the default');

select pg_temp.expect_value(
  $$select is_default::text from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd25',
      'videos', 'Videos', false,
      pg_temp.morning_v1()->'nodes', pg_temp.morning_v1()->'edges')$$,
  'true', 'demoting the only default keeps it default instead of leaving none');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd25' and is_default$$,
  '1', 'exactly one default survives a demote attempt');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.enqueue_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd25', null, '{"text":"fenced idea"}'::jsonb)$$,
  'ideas:ready', 'the persona enqueues on its default');

select pg_temp.expect_value(
  $$select (claim_token is not null)::text from public.claim_next_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd25', null, 'ideas',
      timestamptz '2026-06-01 13:00:00+00')$$,
  'true', 'a claim hands out a fencing token');

select pg_temp.expect_state(
  $$select public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.item_id('dddddddd-dddd-dddd-dddd-dddddddddd25', 'videos', 'ideas', 'claimed'),
      '[{"text":"stale"}]'::jsonb,
      timestamptz '2026-06-01 13:01:00+00',
      'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee')$$,
  'PT409', 'a submit with a foreign claim token is fenced out');

select pg_temp.expect_value(
  $$select node_id || ':' || status from public.submit_pipeline_item(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      pg_temp.item_id('dddddddd-dddd-dddd-dddd-dddddddddd25', 'videos', 'ideas', 'claimed'),
      '[{"text":"fenced idea"}]'::jsonb,
      timestamptz '2026-06-01 13:02:00+00',
      (select claim_token from public.persona_pipeline_items
       where id = pg_temp.item_id('dddddddd-dddd-dddd-dddd-dddddddddd25', 'videos', 'ideas', 'claimed')))$$,
  'review:ready', 'a submit with the claim token moves the item on');

select pg_temp.expect_value(
  $$select slug || ':' || is_default::text from public.save_persona_pipeline(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      'dddddddd-dddd-dddd-dddd-dddddddddd26',
      'main', 'Main', true,
      pg_temp.morning_v1()->'nodes', pg_temp.morning_v1()->'edges')$$,
  'main:true', 'the versioned persona saves a graph');

select pg_temp.expect_state(
  $$insert into public.persona_pipeline_items
      (user_id, persona_id, pipeline_id, pipeline_version, node_id, status)
    select 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
           'dddddddd-dddd-dddd-dddd-dddddddddd25',
           pipeline.id, pipeline.version, 'ideas', 'ready'
    from public.persona_pipelines as pipeline
    where pipeline.persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd26'
    limit 1$$,
  '23503', 'an item cannot point at another persona pipeline');

rollback;
