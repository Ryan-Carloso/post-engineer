do $$
declare
  row record;
  v_nodes jsonb;
  v_edges jsonb;
  v_schedule text;
  v_source text;
  v_type text;
  v_gate text;
  v_x numeric;
  v_y numeric;
  v_version integer;
  v_previous_default boolean;
begin
  for row in
    select pipeline.user_id, pipeline.persona_id, pipeline.slug
    from public.persona_pipelines as pipeline
    where pipeline.version = (
        select max(latest.version)
        from public.persona_pipelines as latest
        where latest.persona_id = pipeline.persona_id and latest.slug = pipeline.slug
      )
      and exists (
        select 1
        from public.user_api_keys as key
        where key.user_id = pipeline.user_id
          and key.revoked_at is null
          and key.approval_mode = 'approval'
          and pipeline.persona_id = any(key.persona_ids)
      )
  loop
    select latest.nodes, latest.edges
      into v_nodes, v_edges
    from public.persona_pipelines as latest
    where latest.user_id = row.user_id
      and latest.persona_id = row.persona_id
      and latest.slug = row.slug
    order by latest.version desc
    limit 1;

    select node->>'id' into v_schedule
    from jsonb_array_elements(v_nodes) as node
    where node->>'type' = 'schedule'
    limit 1;
    if v_schedule is null then
      continue;
    end if;

    select edge->>'source' into v_source
    from jsonb_array_elements(v_edges) as edge
    where edge->>'kind' = 'forward' and edge->>'target' = v_schedule
    limit 1;
    if v_source is null then
      continue;
    end if;

    select node->>'type' into v_type
    from jsonb_array_elements(v_nodes) as node
    where node->>'id' = v_source
    limit 1;
    if v_type = 'human_approval' then
      continue;
    end if;

    select (node->'position'->>'x')::numeric, (node->'position'->>'y')::numeric
      into v_x, v_y
    from jsonb_array_elements(v_nodes) as node
    where node->>'id' = v_schedule;

    v_gate := 'approve-publish';
    while exists (select 1 from jsonb_array_elements(v_nodes) as node where node->>'id' = v_gate) loop
      v_gate := v_gate || '-2';
    end loop;

    v_nodes := (
      select coalesce(jsonb_agg(node), '[]'::jsonb)
      from jsonb_array_elements(v_nodes) as node
    ) || jsonb_build_array(
      jsonb_build_object(
        'id', v_gate,
        'type', 'human_approval',
        'position', jsonb_build_object('x', v_x - 260, 'y', v_y),
        'config', jsonb_build_object(
          'botRole', 'Human',
          'tool', '',
          'claimLeaseMinutes', 15,
          'captions', false,
          'rejectTargetId', v_source,
          'maxLoops', 3
        )
      )
    );

    v_edges := (
      select coalesce(jsonb_agg(edge), '[]'::jsonb)
      from jsonb_array_elements(v_edges) as edge
      where not (edge->>'kind' = 'forward' and edge->>'target' = v_schedule)
    ) || jsonb_build_array(
      jsonb_build_object('id', v_source || '-' || v_gate, 'source', v_source, 'target', v_gate, 'kind', 'forward'),
      jsonb_build_object('id', v_gate || '-' || v_schedule, 'source', v_gate, 'target', v_schedule, 'kind', 'forward'),
      jsonb_build_object('id', v_gate || '-' || v_source || '-reject', 'source', v_gate, 'target', v_source, 'kind', 'reject')
    );

    select coalesce(max(latest.version), 0) + 1
      into v_version
    from public.persona_pipelines as latest
    where latest.persona_id = row.persona_id and latest.slug = row.slug;

    select latest.is_default into v_previous_default
    from public.persona_pipelines as latest
    where latest.user_id = row.user_id
      and latest.persona_id = row.persona_id
      and latest.slug = row.slug
    order by latest.version desc
    limit 1;

    if v_previous_default then
      update public.persona_pipelines as pipeline
      set is_default = false
      where pipeline.user_id = row.user_id
        and pipeline.persona_id = row.persona_id
        and pipeline.is_default;
    end if;

    insert into public.persona_pipelines (user_id, persona_id, slug, name, is_default, version, nodes, edges)
    select row.user_id, row.persona_id, latest.slug, latest.name, v_previous_default, v_version, v_nodes, v_edges
    from public.persona_pipelines as latest
    where latest.user_id = row.user_id
      and latest.persona_id = row.persona_id
      and latest.slug = row.slug
    order by latest.version desc
    limit 1;
  end loop;
end;
$$;
