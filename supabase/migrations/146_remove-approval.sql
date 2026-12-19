update public.scheduled_posts
set status = 'failed',
    error = 'Approval was removed, so this post was not published. Pick a new time or retry it.',
    publish_not_before = null,
    media_expires_at = now() + interval '7 days'
where status = 'awaiting_approval';

alter table public.scheduled_posts drop constraint if exists scheduled_posts_status_check;
alter table public.scheduled_posts
  add constraint scheduled_posts_status_check
  check (
    status in (
      'pending', 'generating', 'ready',
      'publishing', 'published', 'failed', 'expired', 'cancelled'
    )
  );

alter table public.scheduled_posts drop constraint if exists scheduled_posts_ready_description_check;
alter table public.scheduled_posts
  add constraint scheduled_posts_ready_description_check
  check (status not in ('ready', 'publishing') or char_length(btrim(coalesce(description, ''))) > 0);

alter table public.scheduled_posts drop column if exists rejected_reason;

do $$
declare
  v_pipeline record;
  v_nodes jsonb;
  v_edges jsonb;
  v_gate text;
  v_before text;
  v_after text;
begin
  for v_pipeline in
    select pipeline.id, pipeline.nodes, pipeline.edges
    from public.persona_pipelines as pipeline
    where exists (
      select 1 from jsonb_array_elements(pipeline.nodes) as node where node->>'type' = 'human_approval'
    )
    for update
  loop
    v_nodes := v_pipeline.nodes;
    select coalesce(jsonb_agg(element.edge order by element.position), '[]'::jsonb) into v_edges
    from jsonb_array_elements(v_pipeline.edges) with ordinality as element(edge, position)
    where element.edge->>'kind' = 'forward';

    loop
      select node->>'id' into v_gate
      from jsonb_array_elements(v_nodes) as node
      where node->>'type' = 'human_approval'
      limit 1;
      exit when not found;

      v_before := (
        select edge->>'source' from jsonb_array_elements(v_edges) as edge where edge->>'target' = v_gate limit 1
      );
      v_after := (
        select edge->>'target' from jsonb_array_elements(v_edges) as edge where edge->>'source' = v_gate limit 1
      );

      if v_after is not null then
        update public.persona_pipeline_items as item
        set node_id = v_after,
            status = 'ready',
            claim_token = null,
            claim_expires_at = null,
            updated_at = now()
        where item.pipeline_id = v_pipeline.id
          and item.node_id = v_gate
          and item.status in ('ready', 'claimed');
      end if;

      select coalesce(jsonb_agg(element.node order by element.position), '[]'::jsonb) into v_nodes
      from jsonb_array_elements(v_nodes) with ordinality as element(node, position)
      where element.node->>'id' <> v_gate;

      select coalesce(jsonb_agg(element.edge order by element.position), '[]'::jsonb) into v_edges
      from jsonb_array_elements(v_edges) with ordinality as element(edge, position)
      where element.edge->>'source' <> v_gate and element.edge->>'target' <> v_gate;

      if v_before is not null and v_after is not null then
        v_edges := v_edges || jsonb_build_array(jsonb_build_object(
          'id', left(v_before || '-' || v_after, 64),
          'source', v_before,
          'target', v_after,
          'kind', 'forward'
        ));
      end if;
    end loop;

    update public.persona_pipelines as pipeline
    set nodes = v_nodes, edges = v_edges
    where pipeline.id = v_pipeline.id;
  end loop;
end $$;

update public.persona_pipelines as pipeline
set nodes = (
  select coalesce(jsonb_agg(element.node #- '{config,rejectTargetId}' #- '{config,maxLoops}' order by element.position), '[]'::jsonb)
  from jsonb_array_elements(pipeline.nodes) with ordinality as element(node, position)
)
where exists (
  select 1
  from jsonb_array_elements(pipeline.nodes) as node
  where node->'config' ?| array['rejectTargetId', 'maxLoops']
);

drop function if exists public.decide_pipeline_item(uuid, uuid, text, text, timestamptz, text);
drop function if exists public.reject_pipeline_item(uuid, uuid, text, timestamptz, boolean, uuid);
drop function if exists public.list_gate_items(uuid, integer);
drop function if exists public.claim_next_pipeline_item(uuid, uuid, text, text, boolean, timestamptz);
drop function if exists public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz, boolean, uuid);
drop function if exists public.save_persona_pipeline(uuid, uuid, text, text, boolean, jsonb, jsonb, boolean);
drop function if exists public.pipeline_graph_has_gate(jsonb, jsonb);

alter table public.persona_pipeline_items
  drop column if exists loop_count,
  drop column if exists reject_comments;

CREATE OR REPLACE FUNCTION public.claim_next_pipeline_item(p_user_id uuid, p_persona_id uuid, p_slug text, p_node_id text, p_now timestamp with time zone)
 RETURNS SETOF persona_pipeline_items
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_slug text;
  v_exists uuid;
  v_id uuid;
  v_pipeline uuid;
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
      claim_token = gen_random_uuid(),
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
$function$
;

revoke execute on function public.claim_next_pipeline_item(uuid, uuid, text, text, timestamptz) from public;
revoke execute on function public.claim_next_pipeline_item(uuid, uuid, text, text, timestamptz) from anon;
revoke execute on function public.claim_next_pipeline_item(uuid, uuid, text, text, timestamptz) from authenticated;
grant execute on function public.claim_next_pipeline_item(uuid, uuid, text, text, timestamptz) to service_role;

CREATE OR REPLACE FUNCTION public.submit_pipeline_item(p_user_id uuid, p_item_id uuid, p_items jsonb, p_now timestamp with time zone, p_claim_token uuid DEFAULT NULL::uuid)
 RETURNS SETOF persona_pipeline_items
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_persona uuid;
  v_pipeline uuid;
  v_version integer;
  v_node text;
  v_token uuid;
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
  select item.persona_id, item.pipeline_id, item.pipeline_version, item.node_id, item.claim_token
    into v_persona, v_pipeline, v_version, v_node, v_token
  from public.persona_pipeline_items as item
  where item.id = p_item_id and item.user_id = p_user_id
  for update;
  if not found then
    raise exception 'pipeline item not found' using errcode = 'PT404';
  end if;
  if p_claim_token is not null and p_claim_token is distinct from v_token then
    raise exception 'pipeline item claim conflict' using errcode = 'PT409';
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
        claim_token = null,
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
        claim_token = null,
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
$function$
;

revoke execute on function public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz, uuid) from public;
revoke execute on function public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz, uuid) from anon;
revoke execute on function public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz, uuid) from authenticated;
grant execute on function public.submit_pipeline_item(uuid, uuid, jsonb, timestamptz, uuid) to service_role;

CREATE OR REPLACE FUNCTION public.save_persona_pipeline(p_user_id uuid, p_persona_id uuid, p_slug text, p_name text, p_is_default boolean, p_nodes jsonb, p_edges jsonb)
 RETURNS TABLE(pipeline_id uuid, slug text, name text, is_default boolean, version integer, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
        and pipeline.is_default
        and pipeline.slug <> v_slug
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
$function$
;

revoke execute on function public.save_persona_pipeline(uuid, uuid, text, text, boolean, jsonb, jsonb) from public;
revoke execute on function public.save_persona_pipeline(uuid, uuid, text, text, boolean, jsonb, jsonb) from anon;
revoke execute on function public.save_persona_pipeline(uuid, uuid, text, text, boolean, jsonb, jsonb) from authenticated;
grant execute on function public.save_persona_pipeline(uuid, uuid, text, text, boolean, jsonb, jsonb) to service_role;

CREATE OR REPLACE FUNCTION public.delete_slot_if_not_last(p_slot_id uuid, p_user_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_schedule_id uuid;
  v_status text;
  v_remaining int;
begin
  select schedule_id, status into v_schedule_id, v_status
  from public.scheduled_posts
  where id = p_slot_id and user_id = p_user_id
  for update;

  if not found then
    return 'not_found';
  end if;

  if v_status not in ('pending', 'ready', 'failed', 'expired') then
    return 'not_deletable';
  end if;

  select count(*) into v_remaining
  from public.scheduled_posts
  where schedule_id = v_schedule_id and id <> p_slot_id;

  if v_remaining = 0 then
    return 'is_last_slot';
  end if;

  delete from public.scheduled_posts
  where id = p_slot_id and user_id = p_user_id;

  return 'deleted';
end;
$function$
;

revoke execute on function public.delete_slot_if_not_last(uuid, uuid) from public;
revoke execute on function public.delete_slot_if_not_last(uuid, uuid) from anon;
revoke execute on function public.delete_slot_if_not_last(uuid, uuid) from authenticated;
grant execute on function public.delete_slot_if_not_last(uuid, uuid) to service_role;

drop function if exists public.review_video_script(uuid, uuid, text, text);
drop index if exists public.video_scripts_claimable_idx;
alter table public.video_scripts drop constraint if exists video_scripts_status_check;

update public.video_scripts
set status = case
  when status in ('draft', 'approved') and jsonb_array_length(sources) > 0 and sources_verified_at is not null then 'ready'
  else 'discarded'
end
where status in ('draft', 'approved', 'rejected');

alter table public.video_scripts alter column status set default 'ready';
alter table public.video_scripts
  add constraint video_scripts_status_check
  check (status in ('ready', 'in_production', 'used', 'discarded'));
alter table public.video_scripts rename column review_note to release_note;
alter table public.video_scripts
  rename constraint video_scripts_review_note_check to video_scripts_release_note_check;
alter table public.video_scripts drop column if exists reviewed_at;

create index if not exists video_scripts_claimable_idx
  on public.video_scripts (user_id, created_at, id)
  where status = 'ready';

create or replace function public.claim_next_video_script(
  p_user_id uuid,
  p_persona_ids uuid[]
)
returns setof public.video_scripts
language sql
volatile
security definer
set search_path = public
as $$
  with next_script as (
    select id
    from public.video_scripts
    where user_id = p_user_id
      and status = 'ready'
      and (p_persona_ids is null or persona_id = any (p_persona_ids))
    order by created_at asc, id asc
    limit 1
    for update skip locked
  )
  update public.video_scripts as script
  set status = 'in_production',
      claimed_at = now(),
      persona_card = (select persona.identity_card from public.personas as persona where persona.id = script.persona_id)
  from next_script
  where script.id = next_script.id and script.status = 'ready'
  returning script.*;
$$;

revoke execute on function public.claim_next_video_script(uuid, uuid[]) from public;
revoke execute on function public.claim_next_video_script(uuid, uuid[]) from anon;
revoke execute on function public.claim_next_video_script(uuid, uuid[]) from authenticated;
grant execute on function public.claim_next_video_script(uuid, uuid[]) to service_role;
