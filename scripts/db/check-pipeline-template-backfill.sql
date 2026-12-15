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
  ('dddddddd-dddd-dddd-dddd-dddddddddd31', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'NoPipeline'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd32', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'CustomOnly'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd33', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'FalseDefault'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd34', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'HasDefault'),
  ('dddddddd-dddd-dddd-dddd-dddddddddd35', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'UngatedDefault');

insert into public.persona_pipelines (user_id, persona_id, slug, name, is_default, version, nodes, edges)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'dddddddd-dddd-dddd-dddd-dddddddddd32', 'custom', 'Custom', false, 1, '[]'::jsonb, '[]'::jsonb),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'dddddddd-dddd-dddd-dddd-dddddddddd33', 'default', 'Synthetic v1', false, 1, '[]'::jsonb, '[]'::jsonb),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'dddddddd-dddd-dddd-dddd-dddddddddd33', 'default', 'Synthetic', false, 2, '[]'::jsonb, '[]'::jsonb),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'dddddddd-dddd-dddd-dddd-dddddddddd34', 'default', 'Mine', true, 1, '[]'::jsonb, '[]'::jsonb),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'dddddddd-dddd-dddd-dddd-dddddddddd35', 'custom', 'Ungated', true, 1,
    '[{"id":"ideas","type":"ideas","position":{"x":0,"y":0},"config":{"botRole":"Ideator","tool":"","claimLeaseMinutes":15,"captions":false}},{"id":"schedule","type":"schedule","position":{"x":280,"y":0},"config":{"botRole":"Publisher","tool":"","claimLeaseMinutes":15,"captions":false}}]'::jsonb,
    '[{"id":"ideas-schedule","source":"ideas","target":"schedule","kind":"forward"}]'::jsonb);

\i supabase/migrations/142_persona-default-pipeline-backfill.sql
\i supabase/migrations/142_persona-default-pipeline-backfill.sql

select pg_temp.expect_value(
  $$select slug || ':' || name || ':' || version::text || ':' || is_default::text
    from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd31'$$,
  'default:Pipeline:1:true', 'a persona with no pipeline gains the default template at version 1');
select pg_temp.expect_value(
  $$select string_agg(elem.node->>'id', ',' order by elem.ordinality)
    from public.persona_pipelines as pipeline
    cross join lateral jsonb_array_elements(pipeline.nodes) with ordinality as elem(node, ordinality)
    where pipeline.persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd31'$$,
  'ideas,approve-idea,generate,edit,approve-cut,schedule', 'the backfilled nodes are the TS default graph');
select pg_temp.expect_value(
  $$select (exists (
      select 1 from jsonb_array_elements(pipeline.edges) as edge
      where edge->>'kind' = 'reject' and edge->>'source' = 'approve-cut' and edge->>'target' = 'edit')
    and exists (
      select 1 from jsonb_array_elements(pipeline.nodes) as node
      where node->>'id' = 'approve-cut' and node->'config'->>'rejectTargetId' = 'edit'))::text
    from public.persona_pipelines as pipeline
    where pipeline.persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd31'$$,
  'true', 'the backfilled graph keeps the approve-cut reject loop');

select pg_temp.expect_value(
  $$select string_agg(slug || ':' || version::text || ':' || is_default::text, ',' order by slug, version)
    from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd32'$$,
  'custom:1:false,default:1:true', 'a non-default-only persona gains a default slug at version 1');
select pg_temp.expect_value(
  $$select name from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd32' and slug = 'custom'$$,
  'Custom', 'the existing non-default pipeline is untouched');

select pg_temp.expect_value(
  $$select string_agg(slug || ':' || version::text || ':' || is_default::text, ',' order by version)
    from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd33'$$,
  'default:1:false,default:2:false,default:3:true',
  'an is_default=false default-slug persona gains the next version as its default');
select pg_temp.expect_value(
  $$select name from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd33' and version = 2$$,
  'Synthetic', 'the synthetic is_default=false row is untouched');

select pg_temp.expect_value(
  $$select slug || ':' || name || ':' || version::text || ':' || is_default::text || ':' || nodes::text
    from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd34'$$,
  'default:Mine:1:true:[]', 'an existing default is untouched by the backfill');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd35'$$,
  '1', 'an ungated non-default-slug default gains no second pipeline');
select pg_temp.expect_value(
  $$select slug || ':' || is_default::text || ':' || jsonb_array_length(nodes)::text
    from public.persona_pipelines
    where persona_id = 'dddddddd-dddd-dddd-dddd-dddddddddd35'$$,
  'custom:true:2', 'the ungated default keeps its graph (no gate is inserted here)');

select pg_temp.expect_value(
  $$select count(*)::text from public.persona_pipelines as pipeline
    where pipeline.is_default
      and not exists (
        select 1 from public.persona_pipelines as other
        where other.persona_id = pipeline.persona_id and other.user_id = pipeline.user_id
          and other.is_default and other.id <> pipeline.id)$$,
  (select count(distinct persona_id)::text from public.persona_pipelines),
  'every seeded persona ends with a default pipeline');

rollback;
