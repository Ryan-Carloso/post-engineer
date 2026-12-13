do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'persona_pipelines' and column_name = 'slug'
  ) then
    alter table public.persona_pipelines add column slug text not null default 'default';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'persona_pipelines' and column_name = 'name'
  ) then
    alter table public.persona_pipelines add column name text not null default 'Pipeline';
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'persona_pipelines' and column_name = 'is_default'
  ) then
    alter table public.persona_pipelines add column is_default boolean not null default true;
    update public.persona_pipelines as pipeline
    set is_default = (
      pipeline.version = (
        select max(newest.version)
        from public.persona_pipelines as newest
        where newest.persona_id = pipeline.persona_id
      )
    );
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.persona_pipelines'::regclass and conname = 'persona_pipelines_slug_check'
  ) then
    alter table public.persona_pipelines
      add constraint persona_pipelines_slug_check
      check (slug ~ '^[a-z0-9][a-z0-9-]{0,47}$');
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.persona_pipelines'::regclass and conname = 'persona_pipelines_name_check'
  ) then
    alter table public.persona_pipelines
      add constraint persona_pipelines_name_check
      check (char_length(name) between 1 and 60);
  end if;
end $$;

create unique index if not exists persona_pipelines_persona_default_idx
  on public.persona_pipelines (persona_id)
  where is_default;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'persona_pipeline_items' and column_name = 'pipeline_id'
  ) then
    alter table public.persona_pipeline_items add column pipeline_id uuid;
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'persona_pipeline_items' and column_name = 'parent_item_id'
  ) then
    alter table public.persona_pipeline_items add column parent_item_id uuid;
  end if;
end $$;

update public.persona_pipeline_items as item
set pipeline_id = pipeline.id
from public.persona_pipelines as pipeline
where pipeline.persona_id = item.persona_id
  and pipeline.version = item.pipeline_version
  and item.pipeline_id is null;

do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'persona_pipeline_items'
      and column_name = 'pipeline_id' and is_nullable = 'YES'
  ) then
    alter table public.persona_pipeline_items alter column pipeline_id set not null;
  end if;
end $$;

do $$
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.persona_pipeline_items'::regclass
      and conname = 'persona_pipeline_items_pipeline_fkey'
  ) then
    alter table public.persona_pipeline_items drop constraint persona_pipeline_items_pipeline_fkey;
  end if;
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.persona_pipelines'::regclass
      and conname = 'persona_pipelines_persona_version_key'
  ) then
    alter table public.persona_pipelines drop constraint persona_pipelines_persona_version_key;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.persona_pipelines'::regclass
      and conname = 'persona_pipelines_persona_slug_version_key'
  ) then
    alter table public.persona_pipelines
      add constraint persona_pipelines_persona_slug_version_key unique (persona_id, slug, version);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.persona_pipeline_items'::regclass
      and conname = 'persona_pipeline_items_pipeline_id_fkey'
  ) then
    alter table public.persona_pipeline_items
      add constraint persona_pipeline_items_pipeline_id_fkey
      foreign key (pipeline_id) references public.persona_pipelines (id) on delete cascade;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.persona_pipeline_items'::regclass
      and conname = 'persona_pipeline_items_parent_item_id_fkey'
  ) then
    alter table public.persona_pipeline_items
      add constraint persona_pipeline_items_parent_item_id_fkey
      foreign key (parent_item_id) references public.persona_pipeline_items (id) on delete set null;
  end if;
end $$;

create index if not exists persona_pipeline_items_pipeline_idx
  on public.persona_pipeline_items (pipeline_id);

create index if not exists persona_pipeline_items_parent_idx
  on public.persona_pipeline_items (parent_item_id)
  where parent_item_id is not null;

drop function if exists public.save_persona_pipeline(uuid, uuid, jsonb, jsonb);

create or replace function public.save_persona_pipeline(
  p_user_id uuid,
  p_persona_id uuid,
  p_slug text,
  p_name text,
  p_is_default boolean,
  p_nodes jsonb,
  p_edges jsonb
)
returns table (
  pipeline_id uuid,
  slug text,
  name text,
  is_default boolean,
  version integer,
  created_at timestamptz
)
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_slug text;
  v_name text;
  v_default boolean;
  v_id uuid;
  v_version integer;
  v_created timestamptz;
begin
  if jsonb_typeof(p_nodes) is distinct from 'array' or jsonb_typeof(p_edges) is distinct from 'array' then
    raise exception 'graph must be arrays' using errcode = 'PT400';
  end if;
  perform 1
  from public.personas as persona
  where persona.id = p_persona_id and persona.user_id = p_user_id
  for update;
  if not found then
    raise exception 'persona not found' using errcode = 'PT404';
  end if;
  v_slug := nullif(btrim(coalesce(p_slug, '')), '');
  if v_slug is null then
    select pipeline.slug into v_slug
    from public.persona_pipelines as pipeline
    where pipeline.persona_id = p_persona_id
      and pipeline.user_id = p_user_id
      and pipeline.is_default
    limit 1;
  end if;
  if v_slug is null then
    v_slug := 'default';
  end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{0,47}$' then
    raise exception 'pipeline slug' using errcode = 'PT400';
  end if;
  v_name := nullif(btrim(coalesce(p_name, '')), '');
  if v_name is null then
    select pipeline.name into v_name
    from public.persona_pipelines as pipeline
    where pipeline.persona_id = p_persona_id
      and pipeline.user_id = p_user_id
      and pipeline.slug = v_slug
    order by pipeline.version desc
    limit 1;
  end if;
  if v_name is null then
    v_name := 'Pipeline';
  end if;
  if char_length(v_name) > 60 then
    raise exception 'pipeline name length' using errcode = 'PT400';
  end if;
  if p_is_default is null then
    select pipeline.is_default into v_default
    from public.persona_pipelines as pipeline
    where pipeline.persona_id = p_persona_id
      and pipeline.user_id = p_user_id
      and pipeline.slug = v_slug
    order by pipeline.version desc
    limit 1;
    if v_default is null then
      v_default := not exists (
        select 1
        from public.persona_pipelines as pipeline
        where pipeline.persona_id = p_persona_id
          and pipeline.user_id = p_user_id
      );
    end if;
  else
    v_default := p_is_default;
  end if;
  if not v_default then
    v_default := not exists (
      select 1
      from public.persona_pipelines as pipeline
      where pipeline.persona_id = p_persona_id
        and pipeline.user_id = p_user_id
    );
  end if;
  if v_default then
    update public.persona_pipelines as pipeline
    set is_default = false
    where pipeline.persona_id = p_persona_id
      and pipeline.user_id = p_user_id
      and pipeline.is_default;
  end if;
  insert into public.persona_pipelines (user_id, persona_id, slug, name, is_default, version, nodes, edges)
  values (
    p_user_id,
    p_persona_id,
    v_slug,
    v_name,
    v_default,
    coalesce((
      select max(pipeline.version)
      from public.persona_pipelines as pipeline
      where pipeline.persona_id = p_persona_id and pipeline.slug = v_slug
    ), 0) + 1,
    p_nodes,
    p_edges
  )
  returning persona_pipelines.id, persona_pipelines.version, persona_pipelines.created_at
  into v_id, v_version, v_created;
  return query select v_id, v_slug, v_name, v_default, v_version, v_created;
end;
$$;

drop function if exists public.enqueue_pipeline_item(uuid, uuid, jsonb);

create or replace function public.enqueue_pipeline_item(
  p_user_id uuid,
  p_persona_id uuid,
  p_slug text,
  p_output jsonb
)
returns setof public.persona_pipeline_items
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_slug text;
  v_pipeline uuid;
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
  v_slug := nullif(btrim(coalesce(p_slug, '')), '');
  if v_slug is null then
    select pipeline.slug into v_slug
    from public.persona_pipelines as pipeline
    where pipeline.persona_id = p_persona_id
      and pipeline.user_id = p_user_id
      and pipeline.is_default
    limit 1;
  end if;
  if v_slug is null then
    v_slug := 'default';
  end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{0,47}$' then
    raise exception 'pipeline slug' using errcode = 'PT400';
  end if;
  select pipeline.id, pipeline.version, pipeline.nodes, pipeline.edges
    into v_pipeline, v_version, v_nodes, v_edges
  from public.persona_pipelines as pipeline
  where pipeline.persona_id = p_persona_id
    and pipeline.user_id = p_user_id
    and pipeline.slug = v_slug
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
  insert into public.persona_pipeline_items (user_id, persona_id, pipeline_id, pipeline_version, node_id, status, output)
  values (p_user_id, p_persona_id, v_pipeline, v_version, v_start, 'ready', p_output)
  returning id into v_id;
  return query select * from public.persona_pipeline_items as item where item.id = v_id;
end;
$$;

drop function if exists public.claim_next_pipeline_item(uuid, uuid, text, timestamptz);
drop function if exists public.claim_next_pipeline_item(uuid, uuid, text, text, boolean, timestamptz);

create or replace function public.claim_next_pipeline_item(
  p_user_id uuid,
  p_persona_id uuid,
  p_slug text,
  p_node_id text,
  p_machine boolean,
  p_now timestamptz
)
returns setof public.persona_pipeline_items
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_slug text;
  v_exists uuid;
  v_id uuid;
  v_pipeline uuid;
  v_type text;
  v_lease integer;
  v_updated integer;
begin
  v_slug := nullif(btrim(coalesce(p_slug, '')), '');
  if v_slug is null then
    select pipeline.slug into v_slug
    from public.persona_pipelines as pipeline
    where pipeline.persona_id = p_persona_id
      and pipeline.user_id = p_user_id
      and pipeline.is_default
    limit 1;
  end if;
  if v_slug is null then
    v_slug := 'default';
  end if;
  if v_slug !~ '^[a-z0-9][a-z0-9-]{0,47}$' then
    raise exception 'pipeline slug' using errcode = 'PT400';
  end if;
  select pipeline.id into v_exists
  from public.persona_pipelines as pipeline
  where pipeline.persona_id = p_persona_id
    and pipeline.user_id = p_user_id
    and pipeline.slug = v_slug
  limit 1;
  if v_exists is null then
    raise exception 'pipeline not found' using errcode = 'PT404';
  end if;

  select item.id, item.pipeline_id
    into v_id, v_pipeline
  from public.persona_pipeline_items as item
  join public.persona_pipelines as pipeline on pipeline.id = item.pipeline_id
  where item.user_id = p_user_id
    and item.persona_id = p_persona_id
    and pipeline.slug = v_slug
    and item.node_id = p_node_id
    and (
      item.status = 'ready'
        or (item.status = 'claimed' and (item.claim_expires_at is null or item.claim_expires_at <= p_now))
    )
  order by item.created_at asc, item.id asc
  limit 1
  for update of item skip locked;

  if v_id is null then
    return;
  end if;

  select node->>'type'
    into v_type
  from public.persona_pipelines as pipeline
  cross join lateral jsonb_array_elements(pipeline.nodes) as node
  where pipeline.id = v_pipeline
    and node->>'id' = p_node_id
  limit 1;
  if coalesce(p_machine, false) and v_type = 'human_approval' then
    raise exception 'gate owner only' using errcode = 'PT403';
  end if;

  select coalesce((node->'config'->>'claimLeaseMinutes')::integer, 15)
    into v_lease
  from public.persona_pipelines as pipeline
  cross join lateral jsonb_array_elements(pipeline.nodes) as node
  where pipeline.id = v_pipeline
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
  p_items jsonb,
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
  v_pipeline uuid;
  v_version integer;
  v_node text;
  v_next text;
  v_type text;
  v_count integer;
  v_updated integer;
begin
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'items must be an array' using errcode = 'PT400';
  end if;
  v_count := jsonb_array_length(p_items);
  if v_count < 1 or v_count > 10 then
    raise exception 'items length' using errcode = 'PT400';
  end if;
  if exists (
    select 1
    from jsonb_array_elements(p_items) as element(payload)
    where jsonb_typeof(element.payload) is distinct from 'object'
  ) then
    raise exception 'items must hold objects' using errcode = 'PT400';
  end if;
  select item.persona_id, item.pipeline_id, item.pipeline_version, item.node_id
    into v_persona, v_pipeline, v_version, v_node
  from public.persona_pipeline_items as item
  where item.id = p_item_id and item.user_id = p_user_id
  for update;
  if not found then
    raise exception 'pipeline item not found' using errcode = 'PT404';
  end if;
  select edge->>'target' into v_next
  from public.persona_pipelines as pipeline
  cross join lateral jsonb_array_elements(pipeline.edges) as edge
  where pipeline.id = v_pipeline
    and edge->>'source' = v_node
    and edge->>'kind' = 'forward'
  limit 1;

  if v_next is null then
    select node->>'type' into v_type
    from public.persona_pipelines as pipeline
    cross join lateral jsonb_array_elements(pipeline.nodes) as node
    where pipeline.id = v_pipeline
      and node->>'id' = v_node
    limit 1;
    if v_type is distinct from 'schedule' then
      raise exception 'pipeline item has no next node' using errcode = 'PT400';
    end if;
    if v_count > 1 then
      raise exception 'pipeline item has no next node to fan out' using errcode = 'PT400';
    end if;
    update public.persona_pipeline_items as item
    set status = 'done',
        claim_expires_at = null,
        output = p_items->0,
        updated_at = p_now
    where item.id = p_item_id
      and item.user_id = p_user_id
      and item.status = 'claimed'
      and item.claim_expires_at > p_now;
    get diagnostics v_updated = row_count;
    if v_updated = 0 then
      raise exception 'pipeline item claim conflict' using errcode = 'PT409';
    end if;
    return query select * from public.persona_pipeline_items as item where item.id = p_item_id;
    return;
  end if;

  if v_count = 1 then
    update public.persona_pipeline_items as item
    set node_id = v_next,
        status = 'ready',
        claim_expires_at = null,
        output = p_items->0,
        updated_at = p_now
    where item.id = p_item_id
      and item.user_id = p_user_id
      and item.status = 'claimed'
      and item.claim_expires_at > p_now;
    get diagnostics v_updated = row_count;
    if v_updated = 0 then
      raise exception 'pipeline item claim conflict' using errcode = 'PT409';
    end if;
    return query select * from public.persona_pipeline_items as item where item.id = p_item_id;
    return;
  end if;

  update public.persona_pipeline_items as item
  set status = 'done',
      claim_expires_at = null,
      output = jsonb_build_object('items', p_items),
      updated_at = p_now
  where item.id = p_item_id
    and item.user_id = p_user_id
    and item.status = 'claimed'
    and item.claim_expires_at > p_now;
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception 'pipeline item claim conflict' using errcode = 'PT409';
  end if;
  insert into public.persona_pipeline_items (
    user_id, persona_id, pipeline_id, pipeline_version, node_id, parent_item_id, status, output
  )
  select p_user_id, v_persona, v_pipeline, v_version, v_next, p_item_id, 'ready', element.payload
  from jsonb_array_elements(p_items) as element(payload);
  return query
    select *
    from public.persona_pipeline_items as item
    where item.id = p_item_id or item.parent_item_id = p_item_id
    order by (item.id = p_item_id) desc, item.created_at asc, item.id asc;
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
  v_pipeline uuid;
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
  select item.pipeline_id, item.node_id, item.loop_count, item.reject_comments
    into v_pipeline, v_node, v_loop, v_comments
  from public.persona_pipeline_items as item
  where item.id = p_item_id and item.user_id = p_user_id
  for update;
  if not found then
    raise exception 'pipeline item not found' using errcode = 'PT404';
  end if;
  select edge->>'target' into v_target
  from public.persona_pipelines as pipeline
  cross join lateral jsonb_array_elements(pipeline.edges) as edge
  where pipeline.id = v_pipeline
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
  where pipeline.id = v_pipeline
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

drop function if exists public.decide_pipeline_item(uuid, uuid, text, text, timestamptz);

create or replace function public.decide_pipeline_item(
  p_user_id uuid,
  p_item_id uuid,
  p_decision text,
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
  v_decision text;
  v_comment text;
  v_pipeline uuid;
  v_node text;
  v_status text;
  v_type text;
  v_next text;
  v_target text;
  v_loop integer;
  v_comments jsonb;
  v_max_loops integer;
  v_next_loop integer;
  v_updated integer;
begin
  v_decision := lower(btrim(coalesce(p_decision, '')));
  if v_decision is distinct from 'approve' and v_decision is distinct from 'reject' then
    raise exception 'pipeline decision' using errcode = 'PT400';
  end if;
  v_comment := btrim(coalesce(p_comment, ''));
  if char_length(v_comment) > 1000 then
    raise exception 'reject comment length' using errcode = 'PT400';
  end if;
  select item.pipeline_id, item.node_id, item.status, item.loop_count, item.reject_comments
    into v_pipeline, v_node, v_status, v_loop, v_comments
  from public.persona_pipeline_items as item
  where item.id = p_item_id and item.user_id = p_user_id
  for update;
  if not found then
    raise exception 'pipeline item not found' using errcode = 'PT404';
  end if;
  select node->>'type' into v_type
  from public.persona_pipelines as pipeline
  cross join lateral jsonb_array_elements(pipeline.nodes) as node
  where pipeline.id = v_pipeline
    and node->>'id' = v_node
  limit 1;
  if v_type is distinct from 'human_approval' then
    raise exception 'pipeline node is not a gate' using errcode = 'PT400';
  end if;
  if v_status is distinct from 'ready' then
    raise exception 'pipeline item is not waiting at the gate' using errcode = 'PT400';
  end if;

  if v_decision = 'approve' then
    select edge->>'target' into v_next
    from public.persona_pipelines as pipeline
    cross join lateral jsonb_array_elements(pipeline.edges) as edge
    where pipeline.id = v_pipeline
      and edge->>'source' = v_node
      and edge->>'kind' = 'forward'
    limit 1;
    if v_next is null then
      raise exception 'pipeline item has no next node' using errcode = 'PT400';
    end if;
    update public.persona_pipeline_items as item
    set node_id = v_next,
        status = 'ready',
        claim_expires_at = null,
        updated_at = p_now
    where item.id = p_item_id
      and item.user_id = p_user_id
      and item.status = 'ready';
    get diagnostics v_updated = row_count;
    if v_updated = 0 then
      raise exception 'pipeline item claim conflict' using errcode = 'PT409';
    end if;
    return query select * from public.persona_pipeline_items as item where item.id = p_item_id;
    return;
  end if;

  select edge->>'target' into v_target
  from public.persona_pipelines as pipeline
  cross join lateral jsonb_array_elements(pipeline.edges) as edge
  where pipeline.id = v_pipeline
    and edge->>'source' = v_node
    and edge->>'kind' = 'reject'
  limit 1;
  v_comments := coalesce(v_comments, '[]'::jsonb);
  if v_target is null then
    if char_length(v_comment) > 0 then
      v_comments := v_comments || jsonb_build_array(jsonb_build_object(
        'comment', v_comment,
        'at', p_now,
        'fromNodeId', v_node,
        'loop', v_loop
      ));
    end if;
    update public.persona_pipeline_items as item
    set status = 'failed',
        claim_expires_at = null,
        reject_comments = v_comments,
        updated_at = p_now
    where item.id = p_item_id
      and item.user_id = p_user_id
      and item.status = 'ready';
    get diagnostics v_updated = row_count;
    if v_updated = 0 then
      raise exception 'pipeline item claim conflict' using errcode = 'PT409';
    end if;
    return query select * from public.persona_pipeline_items as item where item.id = p_item_id;
    return;
  end if;

  select coalesce((node->'config'->>'maxLoops')::integer, 3)
    into v_max_loops
  from public.persona_pipelines as pipeline
  cross join lateral jsonb_array_elements(pipeline.nodes) as node
  where pipeline.id = v_pipeline
    and node->>'id' = v_node
  limit 1;
  if v_max_loops is null or v_max_loops < 1 then
    v_max_loops := 3;
  end if;
  v_next_loop := v_loop + 1;
  if char_length(v_comment) > 0 then
    v_comments := v_comments || jsonb_build_array(jsonb_build_object(
      'comment', v_comment,
      'at', p_now,
      'fromNodeId', v_node,
      'loop', v_next_loop
    ));
  end if;
  if v_next_loop > v_max_loops then
    update public.persona_pipeline_items as item
    set status = 'failed',
        claim_expires_at = null,
        loop_count = v_next_loop,
        reject_comments = v_comments,
        updated_at = p_now
    where item.id = p_item_id
      and item.user_id = p_user_id
      and item.status = 'ready';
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
      and item.status = 'ready';
  end if;
  get diagnostics v_updated = row_count;
  if v_updated = 0 then
    raise exception 'pipeline item claim conflict' using errcode = 'PT409';
  end if;
  return query select * from public.persona_pipeline_items as item where item.id = p_item_id;
end;
$$;

drop function if exists public.pipeline_item_counts(uuid, uuid);
drop function if exists public.pipeline_item_counts(uuid, uuid, text);

create or replace function public.pipeline_item_counts(
  p_user_id uuid,
  p_persona_id uuid,
  p_slug text
)
returns table (node_id text, status text, total integer, oldest_ready_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select item.node_id,
         item.status,
         count(*)::integer,
         min(case when item.status = 'ready' then item.created_at end)
  from public.persona_pipeline_items as item
  join public.persona_pipelines as pipeline on pipeline.id = item.pipeline_id
  where item.user_id = p_user_id
    and item.persona_id = p_persona_id
    and pipeline.slug = coalesce(
      nullif(btrim(coalesce(p_slug, '')), ''),
      (
        select default_pipeline.slug
        from public.persona_pipelines as default_pipeline
        where default_pipeline.persona_id = p_persona_id
          and default_pipeline.user_id = p_user_id
          and default_pipeline.is_default
        limit 1
      ),
      'default'
    )
    and item.status in ('ready', 'claimed')
  group by item.node_id, item.status
  order by item.node_id, item.status;
$$;

revoke execute on function public.save_persona_pipeline(uuid, uuid, text, text, boolean, jsonb, jsonb) from public;
revoke execute on function public.save_persona_pipeline(uuid, uuid, text, text, boolean, jsonb, jsonb) from anon;
revoke execute on function public.save_persona_pipeline(uuid, uuid, text, text, boolean, jsonb, jsonb) from authenticated;
grant execute on function public.save_persona_pipeline(uuid, uuid, text, text, boolean, jsonb, jsonb) to service_role;

revoke execute on function public.enqueue_pipeline_item(uuid, uuid, text, jsonb) from public;
revoke execute on function public.enqueue_pipeline_item(uuid, uuid, text, jsonb) from anon;
revoke execute on function public.enqueue_pipeline_item(uuid, uuid, text, jsonb) from authenticated;
grant execute on function public.enqueue_pipeline_item(uuid, uuid, text, jsonb) to service_role;

revoke execute on function public.claim_next_pipeline_item(uuid, uuid, text, text, boolean, timestamptz) from public;
revoke execute on function public.claim_next_pipeline_item(uuid, uuid, text, text, boolean, timestamptz) from anon;
revoke execute on function public.claim_next_pipeline_item(uuid, uuid, text, text, boolean, timestamptz) from authenticated;
grant execute on function public.claim_next_pipeline_item(uuid, uuid, text, text, boolean, timestamptz) to service_role;

revoke execute on function public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz) from public;
revoke execute on function public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz) from anon;
revoke execute on function public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz) from authenticated;
grant execute on function public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz) to service_role;

revoke execute on function public.reject_pipeline_item(uuid, uuid, text, timestamptz) from public;
revoke execute on function public.reject_pipeline_item(uuid, uuid, text, timestamptz) from anon;
revoke execute on function public.reject_pipeline_item(uuid, uuid, text, timestamptz) from authenticated;
grant execute on function public.reject_pipeline_item(uuid, uuid, text, timestamptz) to service_role;

revoke execute on function public.decide_pipeline_item(uuid, uuid, text, text, timestamptz) from public;
revoke execute on function public.decide_pipeline_item(uuid, uuid, text, text, timestamptz) from anon;
revoke execute on function public.decide_pipeline_item(uuid, uuid, text, text, timestamptz) from authenticated;
grant execute on function public.decide_pipeline_item(uuid, uuid, text, text, timestamptz) to service_role;

revoke execute on function public.pipeline_item_counts(uuid, uuid, text) from public;
revoke execute on function public.pipeline_item_counts(uuid, uuid, text) from anon;
revoke execute on function public.pipeline_item_counts(uuid, uuid, text) from authenticated;
grant execute on function public.pipeline_item_counts(uuid, uuid, text) to service_role;
