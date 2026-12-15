begin;

do $$
declare
  v_without_default integer;
  v_without_any_pipeline integer;
  v_false_default_slug integer;
begin
  if to_regprocedure('public.pipeline_graph_has_gate(jsonb, jsonb)') is null then
    raise exception 'preflight failed: public.pipeline_graph_has_gate(jsonb, jsonb) is missing; 142 relies on the 133 gate semantics'
      using errcode = '55000';
  end if;

  select count(*)::integer into v_without_any_pipeline
  from public.personas as persona
  where not exists (
    select 1 from public.persona_pipelines as pipeline
    where pipeline.persona_id = persona.id
  );

  select count(*)::integer into v_without_default
  from public.personas as persona
  where not exists (
    select 1 from public.persona_pipelines as pipeline
    where pipeline.persona_id = persona.id
      and pipeline.is_default
  );

  select count(*)::integer into v_false_default_slug
  from public.personas as persona
  where not exists (
    select 1 from public.persona_pipelines as pipeline
    where pipeline.persona_id = persona.id
      and pipeline.is_default
  )
  and exists (
    select 1 from public.persona_pipelines as pipeline
    where pipeline.persona_id = persona.id
      and pipeline.slug = 'default'
  );

  raise notice '142 impact: % personas have no pipeline rows, % personas have no is_default row (will gain the default template), % of those already hold is_default=false rows under slug default (will gain the next version)',
    v_without_any_pipeline, v_without_default, v_false_default_slug;
end;
$$;

rollback;
