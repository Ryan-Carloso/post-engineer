do $$
declare
  persona_row record;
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
  for persona_row in
    select distinct schedule.persona_id, post.user_id
    from public.scheduled_posts as post
    join public.schedules as schedule on schedule.id = post.schedule_id
    where schedule.persona_id is not null
      and (post.pipeline_status is not null or post.pipeline_error is not null)
      and not exists (
        select 1 from public.persona_pipelines as pipeline
        where pipeline.persona_id = schedule.persona_id
          and pipeline.user_id = post.user_id
      )
  loop
    insert into public.persona_pipelines (user_id, persona_id, slug, name, is_default, version, nodes, edges)
    values (persona_row.user_id, persona_row.persona_id, 'default', 'Pipeline', true, 1,
            v_template_nodes, v_template_edges);
  end loop;
end;
$$;

insert into public.persona_pipeline_items (
  user_id,
  persona_id,
  pipeline_id,
  pipeline_version,
  node_id,
  status,
  output,
  reject_comments,
  legacy_post_id,
  created_at,
  updated_at
)
select
  post.user_id,
  schedule.persona_id,
  graph.id,
  graph.version,
  target.node_id,
  case
    when post.pipeline_status = 'scheduled' then 'done'
    when post.pipeline_status in ('rejected', 'prompt_failed') then 'failed'
    when post.pipeline_status is null then 'failed'
    when post.status = 'awaiting_approval'
      and post.pipeline_status in ('script_awaiting_approval', 'video_awaiting_approval') then 'done'
    else 'ready'
  end,
  jsonb_build_object(
    'text',
    left(
      coalesce(
        nullif(btrim(post.script), ''),
        nullif(btrim(post.description), ''),
        nullif(btrim(post.title), ''),
        nullif(btrim(post.pipeline_error), ''),
        nullif(btrim(post.rejected_reason), ''),
        'Pipeline post'
      ),
      20000
    ),
    'error', post.pipeline_error,
    'legacyPostId', post.id
  ),
  case
    when coalesce(nullif(btrim(post.rejected_reason), ''), nullif(btrim(post.pipeline_error), '')) is null
      then '[]'::jsonb
    else jsonb_build_array(jsonb_build_object(
      'comment', coalesce(nullif(btrim(post.rejected_reason), ''), nullif(btrim(post.pipeline_error), '')),
      'at', post.updated_at,
      'fromNodeId', target.node_id,
      'loop', 0
    ))
  end,
  post.id,
  post.created_at,
  now()
from public.scheduled_posts as post
inner join public.schedules as schedule
  on schedule.id = post.schedule_id
  and schedule.persona_id is not null
inner join lateral (
  select pipeline.id, pipeline.version, pipeline.nodes
  from public.persona_pipelines as pipeline
  where pipeline.user_id = post.user_id
    and pipeline.persona_id = schedule.persona_id
  order by pipeline.is_default desc,
           (pipeline.slug = 'default') desc,
           pipeline.version desc
  limit 1
) as graph on true
inner join lateral (
  select coalesce(
    (
      select node->>'id'
      from jsonb_array_elements(graph.nodes) as node
      where node->>'type' = case post.pipeline_status
        when 'scheduled' then 'schedule'
        when 'video_generating' then 'generate'
        when 'script_awaiting_approval' then 'human_approval'
        when 'video_awaiting_approval' then 'human_approval'
        else 'ideas'
      end
      limit 1
    ),
    case
      when post.pipeline_status in ('script_awaiting_approval', 'video_awaiting_approval') then null
      else (
        select node->>'id'
        from jsonb_array_elements(graph.nodes) as node
        where node->>'type' = 'ideas'
        limit 1
      )
    end,
    case
      when post.pipeline_status in ('script_awaiting_approval', 'video_awaiting_approval') then null
      else (
        select node->>'id'
        from jsonb_array_elements(graph.nodes) as node
        limit 1
      )
    end
  ) as node_id
) as target on target.node_id is not null
where (post.pipeline_status is not null or post.pipeline_error is not null)
  and not exists (
    select 1
    from public.persona_pipeline_items as existing
    where existing.legacy_post_id = post.id
  );
