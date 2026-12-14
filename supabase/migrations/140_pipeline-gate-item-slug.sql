drop function if exists public.list_gate_items(uuid, integer);

create or replace function public.list_gate_items(
  p_user_id uuid,
  p_limit integer
)
returns table (
  id uuid,
  user_id uuid,
  persona_id uuid,
  pipeline_id uuid,
  pipeline_slug text,
  parent_item_id uuid,
  pipeline_version integer,
  node_id text,
  status text,
  claim_expires_at timestamptz,
  claim_token uuid,
  legacy_post_id uuid,
  loop_count integer,
  reject_comments jsonb,
  output jsonb,
  created_at timestamptz,
  updated_at timestamptz,
  node_label text
)
language sql
stable
security definer
set search_path = public
as $$
  select item.id, item.user_id, item.persona_id, item.pipeline_id, pipeline.slug as pipeline_slug,
         item.parent_item_id, item.pipeline_version, item.node_id, item.status, item.claim_expires_at,
         item.claim_token, item.legacy_post_id, item.loop_count, item.reject_comments,
         item.output, item.created_at, item.updated_at,
         node->'config'->>'label' as node_label
  from public.persona_pipeline_items as item
  join public.persona_pipelines as pipeline on pipeline.id = item.pipeline_id
  cross join lateral jsonb_array_elements(pipeline.nodes) as node
  where item.user_id = p_user_id
    and item.status = 'ready'
    and node->>'id' = item.node_id
    and node->>'type' = 'human_approval'
  order by item.created_at asc, item.id asc
  limit greatest(1, least(coalesce(p_limit, 50), 100));
$$;

revoke execute on function public.list_gate_items(uuid, integer) from public;
revoke execute on function public.list_gate_items(uuid, integer) from anon;
revoke execute on function public.list_gate_items(uuid, integer) from authenticated;
grant execute on function public.list_gate_items(uuid, integer) to service_role;
