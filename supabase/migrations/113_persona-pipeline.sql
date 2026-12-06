create table if not exists public.persona_pipelines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  persona_id uuid not null,
  version integer not null,
  nodes jsonb not null,
  edges jsonb not null,
  created_at timestamptz not null default now(),
  constraint persona_pipelines_version_check check (version >= 1),
  constraint persona_pipelines_nodes_array_check check (jsonb_typeof(nodes) = 'array'),
  constraint persona_pipelines_edges_array_check check (jsonb_typeof(edges) = 'array'),
  constraint persona_pipelines_persona_version_key unique (persona_id, version)
);

create table if not exists public.persona_pipeline_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  persona_id uuid not null,
  pipeline_version integer not null,
  node_id text not null,
  status text not null default 'ready',
  claim_expires_at timestamptz,
  loop_count integer not null default 0,
  reject_comments jsonb not null default '[]'::jsonb,
  output jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint persona_pipeline_items_node_id_check check (char_length(node_id) between 1 and 64),
  constraint persona_pipeline_items_version_check check (pipeline_version >= 1),
  constraint persona_pipeline_items_loop_count_check check (loop_count >= 0),
  constraint persona_pipeline_items_status_check check (status in ('ready', 'claimed', 'done', 'failed')),
  constraint persona_pipeline_items_comments_array_check check (jsonb_typeof(reject_comments) = 'array'),
  constraint persona_pipeline_items_output_object_check check (output is null or jsonb_typeof(output) = 'object')
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'persona_pipelines_persona_id_fkey') then
    alter table public.persona_pipelines
      add constraint persona_pipelines_persona_id_fkey
      foreign key (persona_id) references public.personas(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_pipeline_items_persona_id_fkey') then
    alter table public.persona_pipeline_items
      add constraint persona_pipeline_items_persona_id_fkey
      foreign key (persona_id) references public.personas(id) on delete cascade;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'persona_pipeline_items_pipeline_fkey') then
    alter table public.persona_pipeline_items
      add constraint persona_pipeline_items_pipeline_fkey
      foreign key (persona_id, pipeline_version)
      references public.persona_pipelines (persona_id, version) on delete cascade;
  end if;
end $$;

create index if not exists persona_pipelines_persona_version_idx
  on public.persona_pipelines (persona_id, version desc);

create index if not exists persona_pipeline_items_claim_idx
  on public.persona_pipeline_items (user_id, persona_id, node_id, created_at, id)
  where status in ('ready', 'claimed');

alter table public.persona_pipelines enable row level security;
alter table public.persona_pipeline_items enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'persona_pipelines' and policyname = 'persona_pipelines_select_own'
  ) then
    create policy persona_pipelines_select_own on public.persona_pipelines
      for select to authenticated using (auth.uid() = user_id);
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'persona_pipeline_items' and policyname = 'persona_pipeline_items_select_own'
  ) then
    create policy persona_pipeline_items_select_own on public.persona_pipeline_items
      for select to authenticated using (auth.uid() = user_id);
  end if;
end $$;

revoke all on table public.persona_pipelines from anon, authenticated;
revoke all on table public.persona_pipeline_items from anon, authenticated;
grant select on table public.persona_pipelines to authenticated;
grant select on table public.persona_pipeline_items to authenticated;

drop function if exists public.save_persona_pipeline(uuid, uuid, jsonb, jsonb);

create or replace function public.save_persona_pipeline(
  p_user_id uuid,
  p_persona_id uuid,
  p_nodes jsonb,
  p_edges jsonb
)
returns table (version integer, created_at timestamptz)
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_version integer;
  v_created timestamptz;
begin
  perform 1
  from public.personas as persona
  where persona.id = p_persona_id and persona.user_id = p_user_id
  for update;
  if not found then
    raise exception 'persona not found' using errcode = 'PT404';
  end if;
  if jsonb_typeof(p_nodes) is distinct from 'array' or jsonb_typeof(p_edges) is distinct from 'array' then
    raise exception 'graph must be arrays' using errcode = 'PT400';
  end if;
  insert into public.persona_pipelines (user_id, persona_id, version, nodes, edges)
  values (
    p_user_id,
    p_persona_id,
    coalesce((select max(pipeline.version) from public.persona_pipelines as pipeline where pipeline.persona_id = p_persona_id), 0) + 1,
    p_nodes,
    p_edges
  )
  returning persona_pipelines.version, persona_pipelines.created_at into v_version, v_created;
  return query select v_version, v_created;
end;
$$;

drop function if exists public.enqueue_pipeline_item(uuid, uuid, jsonb);

create or replace function public.enqueue_pipeline_item(
  p_user_id uuid,
  p_persona_id uuid,
  p_output jsonb
)
returns setof public.persona_pipeline_items
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_version integer;
  v_nodes jsonb;
  v_edges jsonb;
  v_start text;
  v_starts integer;
  v_id uuid;
begin
  if p_output is not null and jsonb_typeof(p_output) is distinct from 'object' then
    raise exception 'output must be an object' using errcode = 'PT400';
  end if;
  select pipeline.version, pipeline.nodes, pipeline.edges
    into v_version, v_nodes, v_edges
  from public.persona_pipelines as pipeline
  where pipeline.persona_id = p_persona_id and pipeline.user_id = p_user_id
  order by pipeline.version desc
  limit 1
  for update;
  if not found then
    raise exception 'pipeline not found' using errcode = 'PT404';
  end if;
  select count(*) into v_starts
  from jsonb_array_elements(v_nodes) as node
  where not exists (
    select 1
    from jsonb_array_elements(v_edges) as edge
    where edge->>'target' = node->>'id' and edge->>'kind' = 'forward'
  );
  if v_starts <> 1 then
    raise exception 'pipeline needs exactly one start' using errcode = 'PT400';
  end if;
  select node->>'id' into v_start
  from jsonb_array_elements(v_nodes) as node
  where not exists (
    select 1
    from jsonb_array_elements(v_edges) as edge
    where edge->>'target' = node->>'id' and edge->>'kind' = 'forward'
  );
  insert into public.persona_pipeline_items (user_id, persona_id, pipeline_version, node_id, status, output)
  values (p_user_id, p_persona_id, v_version, v_start, 'ready', p_output)
  returning id into v_id;
  return query select * from public.persona_pipeline_items as item where item.id = v_id;
end;
$$;

drop function if exists public.claim_next_pipeline_item(uuid, uuid, text, timestamptz);

create or replace function public.claim_next_pipeline_item(
  p_user_id uuid,
  p_persona_id uuid,
  p_node_id text,
  p_now timestamptz
)
returns setof public.persona_pipeline_items
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_version integer;
  v_lease integer;
  v_updated integer;
begin
  select item.id, item.pipeline_version
    into v_id, v_version
  from public.persona_pipeline_items as item
  where item.user_id = p_user_id
    and item.persona_id = p_persona_id
    and item.node_id = p_node_id
    and (
      item.status = 'ready'
        or (item.status = 'claimed' and (item.claim_expires_at is null or item.claim_expires_at <= p_now))
    )
  order by item.created_at asc, item.id asc
  limit 1
  for update skip locked;

  if v_id is null then
    return;
  end if;

  select coalesce((node->'config'->>'claimLeaseMinutes')::integer, 15)
    into v_lease
  from public.persona_pipelines as pipeline
  cross join lateral jsonb_array_elements(pipeline.nodes) as node
  where pipeline.persona_id = p_persona_id
    and pipeline.user_id = p_user_id
    and pipeline.version = v_version
    and node->>'id' = p_node_id
  limit 1;
  if v_lease is null or v_lease < 1 or v_lease > 1440 then
    v_lease := 15;
  end if;

  update public.persona_pipeline_items as item
  set status = 'claimed',
      claim_expires_at = p_now + make_interval(mins => v_lease),
      updated_at = p_now
  where item.id = v_id
    and item.user_id = p_user_id
    and (
      item.status = 'ready'
        or (item.status = 'claimed' and (item.claim_expires_at is null or item.claim_expires_at <= p_now))
    );
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception 'pipeline item claim conflict' using errcode = 'PT409';
  end if;
  return query select * from public.persona_pipeline_items as item where item.id = v_id;
end;
$$;

drop function if exists public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz);

create or replace function public.submit_pipeline_item(
  p_user_id uuid,
  p_item_id uuid,
  p_output jsonb,
  p_now timestamptz
)
returns setof public.persona_pipeline_items
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_persona uuid;
  v_version integer;
  v_node text;
  v_next text;
  v_type text;
  v_updated integer;
begin
  if p_output is not null and jsonb_typeof(p_output) is distinct from 'object' then
    raise exception 'output must be an object' using errcode = 'PT400';
  end if;
  select item.persona_id, item.pipeline_version, item.node_id
    into v_persona, v_version, v_node
  from public.persona_pipeline_items as item
  where item.id = p_item_id and item.user_id = p_user_id
  for update;
  if not found then
    raise exception 'pipeline item not found' using errcode = 'PT404';
  end if;
  select edge->>'target' into v_next
  from public.persona_pipelines as pipeline
  cross join lateral jsonb_array_elements(pipeline.edges) as edge
  where pipeline.persona_id = v_persona
    and pipeline.version = v_version
    and pipeline.user_id = p_user_id
    and edge->>'source' = v_node
    and edge->>'kind' = 'forward'
  limit 1;
  if v_next is null then
    select node->>'type' into v_type
    from public.persona_pipelines as pipeline
    cross join lateral jsonb_array_elements(pipeline.nodes) as node
    where pipeline.persona_id = v_persona
      and pipeline.version = v_version
      and pipeline.user_id = p_user_id
      and node->>'id' = v_node
    limit 1;
    if v_type is distinct from 'schedule' then
      raise exception 'pipeline item has no next node' using errcode = 'PT400';
    end if;
    update public.persona_pipeline_items as item
    set status = 'done',
        claim_expires_at = null,
        output = p_output,
        updated_at = p_now
    where item.id = p_item_id
      and item.user_id = p_user_id
      and item.status = 'claimed'
      and item.claim_expires_at > p_now;
  else
    update public.persona_pipeline_items as item
    set node_id = v_next,
        status = 'ready',
        claim_expires_at = null,
        output = p_output,
        updated_at = p_now
    where item.id = p_item_id
      and item.user_id = p_user_id
      and item.status = 'claimed'
      and item.claim_expires_at > p_now;
  end if;
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception 'pipeline item claim conflict' using errcode = 'PT409';
  end if;
  return query select * from public.persona_pipeline_items as item where item.id = p_item_id;
end;
$$;

drop function if exists public.reject_pipeline_item(uuid, uuid, text, timestamptz);

create or replace function public.reject_pipeline_item(
  p_user_id uuid,
  p_item_id uuid,
  p_comment text,
  p_now timestamptz
)
returns setof public.persona_pipeline_items
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_persona uuid;
  v_version integer;
  v_node text;
  v_loop integer;
  v_comments jsonb;
  v_target text;
  v_max_loops integer;
  v_next_loop integer;
  v_updated integer;
  v_comment text;
begin
  v_comment := btrim(coalesce(p_comment, ''));
  if char_length(v_comment) < 1 or char_length(v_comment) > 1000 then
    raise exception 'reject comment length' using errcode = 'PT400';
  end if;
  select item.persona_id, item.pipeline_version, item.node_id, item.loop_count, item.reject_comments
    into v_persona, v_version, v_node, v_loop, v_comments
  from public.persona_pipeline_items as item
  where item.id = p_item_id and item.user_id = p_user_id
  for update;
  if not found then
    raise exception 'pipeline item not found' using errcode = 'PT404';
  end if;
  select edge->>'target' into v_target
  from public.persona_pipelines as pipeline
  cross join lateral jsonb_array_elements(pipeline.edges) as edge
  where pipeline.persona_id = v_persona
    and pipeline.version = v_version
    and pipeline.user_id = p_user_id
    and edge->>'source' = v_node
    and edge->>'kind' = 'reject'
  limit 1;
  if v_target is null then
    raise exception 'pipeline node has no reject target' using errcode = 'PT400';
  end if;
  select coalesce((node->'config'->>'maxLoops')::integer, 3)
    into v_max_loops
  from public.persona_pipelines as pipeline
  cross join lateral jsonb_array_elements(pipeline.nodes) as node
  where pipeline.persona_id = v_persona
    and pipeline.version = v_version
    and pipeline.user_id = p_user_id
    and node->>'id' = v_node
  limit 1;
  if v_max_loops is null or v_max_loops < 1 then
    v_max_loops := 3;
  end if;
  v_next_loop := v_loop + 1;
  v_comments := coalesce(v_comments, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
    'comment', v_comment,
    'at', p_now,
    'fromNodeId', v_node,
    'loop', v_next_loop
  ));
  if v_next_loop > v_max_loops then
    update public.persona_pipeline_items as item
    set status = 'failed',
        claim_expires_at = null,
        loop_count = v_next_loop,
        reject_comments = v_comments,
        updated_at = p_now
    where item.id = p_item_id
      and item.user_id = p_user_id
      and item.status = 'claimed'
      and item.claim_expires_at > p_now;
  else
    update public.persona_pipeline_items as item
    set node_id = v_target,
        status = 'ready',
        claim_expires_at = null,
        loop_count = v_next_loop,
        reject_comments = v_comments,
        updated_at = p_now
    where item.id = p_item_id
      and item.user_id = p_user_id
      and item.status = 'claimed'
      and item.claim_expires_at > p_now;
  end if;
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception 'pipeline item claim conflict' using errcode = 'PT409';
  end if;
  return query select * from public.persona_pipeline_items as item where item.id = p_item_id;
end;
$$;

revoke execute on function public.save_persona_pipeline(uuid, uuid, jsonb, jsonb) from public;
revoke execute on function public.save_persona_pipeline(uuid, uuid, jsonb, jsonb) from anon;
revoke execute on function public.save_persona_pipeline(uuid, uuid, jsonb, jsonb) from authenticated;
grant execute on function public.save_persona_pipeline(uuid, uuid, jsonb, jsonb) to service_role;

revoke execute on function public.enqueue_pipeline_item(uuid, uuid, jsonb) from public;
revoke execute on function public.enqueue_pipeline_item(uuid, uuid, jsonb) from anon;
revoke execute on function public.enqueue_pipeline_item(uuid, uuid, jsonb) from authenticated;
grant execute on function public.enqueue_pipeline_item(uuid, uuid, jsonb) to service_role;

revoke execute on function public.claim_next_pipeline_item(uuid, uuid, text, timestamptz) from public;
revoke execute on function public.claim_next_pipeline_item(uuid, uuid, text, timestamptz) from anon;
revoke execute on function public.claim_next_pipeline_item(uuid, uuid, text, timestamptz) from authenticated;
grant execute on function public.claim_next_pipeline_item(uuid, uuid, text, timestamptz) to service_role;

revoke execute on function public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz) from public;
revoke execute on function public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz) from anon;
revoke execute on function public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz) from authenticated;
grant execute on function public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz) to service_role;

revoke execute on function public.reject_pipeline_item(uuid, uuid, text, timestamptz) from public;
revoke execute on function public.reject_pipeline_item(uuid, uuid, text, timestamptz) from anon;
revoke execute on function public.reject_pipeline_item(uuid, uuid, text, timestamptz) from authenticated;
grant execute on function public.reject_pipeline_item(uuid, uuid, text, timestamptz) to service_role;

drop function if exists public.pipeline_item_counts(uuid, uuid);

create or replace function public.pipeline_item_counts(
  p_user_id uuid,
  p_persona_id uuid
)
returns table (node_id text, status text, total integer)
language sql
stable
security definer
set search_path = public
as $$
  select item.node_id, item.status, count(*)::integer
  from public.persona_pipeline_items as item
  where item.user_id = p_user_id
    and item.persona_id = p_persona_id
    and item.status in ('ready', 'claimed')
  group by item.node_id, item.status
  order by item.node_id, item.status;
$$;

revoke execute on function public.pipeline_item_counts(uuid, uuid) from public;
revoke execute on function public.pipeline_item_counts(uuid, uuid) from anon;
revoke execute on function public.pipeline_item_counts(uuid, uuid) from authenticated;
grant execute on function public.pipeline_item_counts(uuid, uuid) to service_role;
