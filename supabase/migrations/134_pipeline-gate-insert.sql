do $$
declare
  persona_row record;
  pipe record;
  v_nodes jsonb;
  v_edges jsonb;
  v_gate_map jsonb;
  v_schedule record;
  v_gate text;
  v_first_source text;
  v_x numeric;
  v_y numeric;
  v_version integer;
  v_new_id uuid;
  v_changed boolean;
  v_template_nodes constant jsonb := '[
    {"id": "ideas", "type": "ideas", "position": {"x": 0, "y": 40},
     "config": {"botRole": "Ideator", "tool": "", "claimLeaseMinutes": 15, "captions": false}},
    {"id": "approve-idea", "type": "human_approval", "position": {"x": 280, "y": 40},
     "config": {"botRole": "Human", "tool": "", "claimLeaseMinutes": 15, "captions": false}},
    {"id": "generate", "type": "generate", "position": {"x": 560, "y": 40},
     "config": {"botRole": "Generator", "tool": "", "claimLeaseMinutes": 15, "captions": false}},
    {"id": "edit", "type": "edit", "position": {"x": 40, "y": 220},
     "config": {"botRole": "Editor", "tool": "", "claimLeaseMinutes": 15, "captions": true}},
    {"id": "approve-cut", "type": "human_approval", "position": {"x": 320, "y": 220},
     "config": {"botRole": "Human", "tool": "", "claimLeaseMinutes": 15, "captions": false,
                "rejectTargetId": "edit", "maxLoops": 3}},
    {"id": "schedule", "type": "schedule", "position": {"x": 600, "y": 220},
     "config": {"botRole": "Publisher", "tool": "", "claimLeaseMinutes": 15, "captions": false}}
  ]'::jsonb;
  v_template_edges constant jsonb := '[
    {"id": "ideas-approve-idea", "source": "ideas", "target": "approve-idea", "kind": "forward"},
    {"id": "approve-idea-generate", "source": "approve-idea", "target": "generate", "kind": "forward"},
    {"id": "generate-edit", "source": "generate", "target": "edit", "kind": "forward"},
    {"id": "edit-approve-cut", "source": "edit", "target": "approve-cut", "kind": "forward"},
    {"id": "approve-cut-schedule", "source": "approve-cut", "target": "schedule", "kind": "forward"},
    {"id": "approve-cut-edit-reject", "source": "approve-cut", "target": "edit", "kind": "reject"}
  ]'::jsonb;
begin
  update public.persona_pipelines as pipeline
  set is_default = true
  where pipeline.id = (
      select candidate.id
      from public.persona_pipelines as candidate
      where candidate.persona_id = pipeline.persona_id
        and candidate.user_id = pipeline.user_id
      order by (candidate.slug = 'default') desc, candidate.version desc, candidate.created_at desc
      limit 1
    )
    and not exists (
      select 1
      from public.persona_pipelines as existing
      where existing.persona_id = pipeline.persona_id
        and existing.user_id = pipeline.user_id
        and existing.is_default
    );

  for persona_row in
    select persona.id as persona_id, persona.user_id
    from public.personas as persona
    where exists (
        select 1
        from public.user_api_keys as key
        where key.user_id = persona.user_id
          and key.revoked_at is null
          and key.approval_mode = 'approval'
          and (key.persona_ids is null or persona.id = any(key.persona_ids))
      )
      or exists (
        select 1
        from public.scheduled_posts as post
        join public.schedules as schedule on schedule.id = post.schedule_id
        where schedule.persona_id = persona.id
          and post.user_id = persona.user_id
          and post.pipeline_status in ('script_awaiting_approval', 'video_awaiting_approval')
      )
  loop
    if not exists (
      select 1 from public.persona_pipelines as pipeline
      where pipeline.persona_id = persona_row.persona_id
        and pipeline.user_id = persona_row.user_id
    ) then
      insert into public.persona_pipelines (user_id, persona_id, slug, name, is_default, version, nodes, edges)
      values (persona_row.user_id, persona_row.persona_id, 'default', 'Pipeline', true, 1,
              v_template_nodes, v_template_edges);
      continue;
    end if;

    for pipe in
      select latest.id, latest.slug, latest.name, latest.is_default, latest.version,
             latest.nodes, latest.edges
      from public.persona_pipelines as latest
      where latest.persona_id = persona_row.persona_id
        and latest.user_id = persona_row.user_id
        and latest.version = (
          select max(newest.version)
          from public.persona_pipelines as newest
          where newest.persona_id = latest.persona_id
            and newest.user_id = latest.user_id
            and newest.slug = latest.slug
        )
    loop
      v_nodes := pipe.nodes;
      v_edges := pipe.edges;
      v_gate_map := '{}'::jsonb;
      v_changed := false;

      if jsonb_array_length(v_nodes) = 0 then
        v_nodes := v_template_nodes;
        v_edges := v_template_edges;
        v_changed := true;
      elsif not exists (
        select 1 from jsonb_array_elements(v_nodes) as node where node->>'type' = 'schedule'
      ) then
        v_gate := 'approve-publish';
        while exists (select 1 from jsonb_array_elements(v_nodes) as node where node->>'id' = v_gate) loop
          v_gate := v_gate || '-2';
        end loop;
        select node->>'id' into v_first_source
        from jsonb_array_elements(v_nodes) as node
        where not exists (
          select 1 from jsonb_array_elements(v_edges) as edge
          where edge->>'source' = node->>'id' and edge->>'kind' = 'forward'
        )
        order by node->>'id'
        limit 1;
        v_nodes := v_nodes || jsonb_build_array(
          jsonb_build_object(
            'id', v_gate, 'type', 'human_approval',
            'position', jsonb_build_object('x', 320, 'y', 220),
            'config', jsonb_build_object(
              'botRole', 'Human', 'tool', '', 'claimLeaseMinutes', 15, 'captions', false,
              'rejectTargetId', v_first_source, 'maxLoops', 3)),
          jsonb_build_object(
            'id', 'schedule', 'type', 'schedule',
            'position', jsonb_build_object('x', 600, 'y', 220),
            'config', jsonb_build_object(
              'botRole', 'Publisher', 'tool', '', 'claimLeaseMinutes', 15, 'captions', false)));
        v_edges := v_edges || coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', (node->>'id') || '-' || v_gate,
            'source', node->>'id', 'target', v_gate, 'kind', 'forward'))
          from jsonb_array_elements(pipe.nodes) as node
          where not exists (
            select 1 from jsonb_array_elements(pipe.edges) as edge
            where edge->>'source' = node->>'id' and edge->>'kind' = 'forward'
          )
        ), '[]'::jsonb) || jsonb_build_array(
          jsonb_build_object('id', v_gate || '-schedule', 'source', v_gate,
                             'target', 'schedule', 'kind', 'forward'),
          jsonb_build_object('id', v_gate || '-' || v_first_source || '-reject', 'source', v_gate,
                             'target', v_first_source, 'kind', 'reject'));
        v_gate_map := jsonb_build_object('schedule', v_gate);
        v_changed := true;
      else
        for v_schedule in
          select node->>'id' as node_id,
                 (node->'position'->>'x')::numeric as x,
                 (node->'position'->>'y')::numeric as y
          from jsonb_array_elements(pipe.nodes) as node
          where node->>'type' = 'schedule'
        loop
          if exists (
              select 1 from jsonb_array_elements(v_edges) as edge
              where edge->>'kind' = 'forward' and edge->>'target' = v_schedule.node_id
            )
            and not exists (
              select 1
              from jsonb_array_elements(v_edges) as edge
              join jsonb_array_elements(v_nodes) as source_node
                on source_node->>'id' = edge->>'source'
              where edge->>'kind' = 'forward'
                and edge->>'target' = v_schedule.node_id
                and source_node->>'type' <> 'human_approval'
            ) then
            continue;
          end if;
          v_gate := 'approve-publish';
          while exists (select 1 from jsonb_array_elements(v_nodes) as node where node->>'id' = v_gate) loop
            v_gate := v_gate || '-2';
          end loop;
          select edge->>'source' into v_first_source
          from jsonb_array_elements(v_edges) as edge
          where edge->>'kind' = 'forward' and edge->>'target' = v_schedule.node_id
          order by edge->>'source'
          limit 1;
          v_x := coalesce(v_schedule.x, 600);
          v_y := coalesce(v_schedule.y, 220);
          v_nodes := v_nodes || jsonb_build_array(jsonb_build_object(
            'id', v_gate, 'type', 'human_approval',
            'position', jsonb_build_object('x', v_x - 260, 'y', v_y),
            'config', jsonb_build_object(
              'botRole', 'Human', 'tool', '', 'claimLeaseMinutes', 15, 'captions', false,
              'rejectTargetId', v_first_source, 'maxLoops', 3)));
          v_edges := coalesce((
            select jsonb_agg(edge)
            from jsonb_array_elements(v_edges) as edge
            where not (edge->>'kind' = 'forward' and edge->>'target' = v_schedule.node_id)
          ), '[]'::jsonb) || coalesce((
            select jsonb_agg(jsonb_build_object(
              'id', (edge->>'source') || '-' || v_gate,
              'source', edge->>'source', 'target', v_gate, 'kind', 'forward'))
            from jsonb_array_elements(pipe.edges) as edge
            where edge->>'kind' = 'forward' and edge->>'target' = v_schedule.node_id
          ), '[]'::jsonb) || jsonb_build_array(
            jsonb_build_object('id', v_gate || '-' || v_schedule.node_id, 'source', v_gate,
                               'target', v_schedule.node_id, 'kind', 'forward'));
          if v_first_source is not null then
            v_edges := v_edges || jsonb_build_array(jsonb_build_object(
              'id', v_gate || '-' || v_first_source || '-reject', 'source', v_gate,
              'target', v_first_source, 'kind', 'reject'));
          end if;
          v_gate_map := v_gate_map || jsonb_build_object(v_schedule.node_id, v_gate);
          v_changed := true;
        end loop;
      end if;

      if not v_changed then
        continue;
      end if;
      if not public.pipeline_graph_has_gate(v_nodes, v_edges) then
        raise exception 'pipeline gate insert failed for persona % slug %',
          persona_row.persona_id, pipe.slug;
      end if;

      select coalesce(max(latest.version), 0) + 1 into v_version
      from public.persona_pipelines as latest
      where latest.persona_id = persona_row.persona_id
        and latest.user_id = persona_row.user_id
        and latest.slug = pipe.slug;

      if pipe.is_default then
        update public.persona_pipelines as pipeline
        set is_default = false
        where pipeline.persona_id = persona_row.persona_id
          and pipeline.user_id = persona_row.user_id
          and pipeline.is_default;
      end if;

      insert into public.persona_pipelines (user_id, persona_id, slug, name, is_default, version, nodes, edges)
      values (persona_row.user_id, persona_row.persona_id, pipe.slug, pipe.name,
              pipe.is_default, v_version, v_nodes, v_edges)
      returning id into v_new_id;

      update public.persona_pipeline_items as item
      set pipeline_id = v_new_id,
          pipeline_version = v_version,
          node_id = case
            when exists (
              select 1 from jsonb_array_elements(v_nodes) as node
              where node->>'id' = coalesce(v_gate_map->>item.node_id, item.node_id)
            ) then coalesce(v_gate_map->>item.node_id, item.node_id)
            else (
              select node->>'id' from jsonb_array_elements(v_nodes) as node
              where node->>'type' = 'human_approval' limit 1
            )
          end,
          status = case
            when v_gate_map ? item.node_id then 'ready'
            when not exists (
              select 1 from jsonb_array_elements(v_nodes) as node
              where node->>'id' = item.node_id
            ) then 'ready'
            else item.status
          end,
          claim_expires_at = case
            when v_gate_map ? item.node_id then null
            when not exists (
              select 1 from jsonb_array_elements(v_nodes) as node
              where node->>'id' = item.node_id
            ) then null
            else item.claim_expires_at
          end,
          claim_token = case
            when v_gate_map ? item.node_id then null
            when not exists (
              select 1 from jsonb_array_elements(v_nodes) as node
              where node->>'id' = item.node_id
            ) then null
            else item.claim_token
          end,
          updated_at = now()
      from public.persona_pipelines as old_pipeline
      where old_pipeline.id = item.pipeline_id
        and old_pipeline.persona_id = persona_row.persona_id
        and old_pipeline.user_id = persona_row.user_id
        and old_pipeline.slug = pipe.slug
        and item.status in ('ready', 'claimed');
    end loop;
  end loop;
end;
$$;
