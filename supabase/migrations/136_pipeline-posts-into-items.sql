insert into public.persona_pipeline_items (
  user_id,
  persona_id,
  pipeline_id,
  pipeline_version,
  node_id,
  status,
  output,
  created_at,
  updated_at
)
select
  post.user_id,
  schedule.persona_id,
  graph.id,
  graph.version,
  target.node_id,
  case when post.pipeline_status = 'scheduled' then 'done' else 'ready' end,
  payload.value,
  post.created_at,
  now()
from public.scheduled_posts as post
inner join public.schedules as schedule
  on schedule.id = post.schedule_id
inner join lateral (
  select pipeline.id, pipeline.version, pipeline.nodes
  from public.persona_pipelines as pipeline
  where pipeline.user_id = post.user_id
    and pipeline.persona_id = schedule.persona_id
  order by pipeline.is_default desc, pipeline.version desc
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
    (
      select node->>'id'
      from jsonb_array_elements(graph.nodes) as node
      where node->>'type' = 'ideas'
      limit 1
    )
  ) as node_id
) as target on target.node_id is not null
inner join lateral (
  select jsonb_build_object(
    'text',
    left(
      btrim(coalesce(nullif(post.script, ''), nullif(post.description, ''), nullif(post.title, ''))),
      20000
    )
  ) as value
) as payload on btrim(coalesce(nullif(post.script, ''), nullif(post.description, ''), nullif(post.title, ''))) <> ''
where post.pipeline_status is not null
  and not exists (
    select 1
    from public.persona_pipeline_items as existing
    where existing.persona_id = schedule.persona_id
      and existing.node_id = target.node_id
      and existing.created_at = post.created_at
  );
