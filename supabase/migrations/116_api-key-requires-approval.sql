alter table public.api_key_persona_permissions
  add column if not exists requires_approval boolean;

update public.api_key_persona_permissions
set requires_approval = not ('publish' = any (scopes))
where requires_approval is null;

alter table public.api_key_persona_permissions
  alter column requires_approval set default true;

alter table public.api_key_persona_permissions
  alter column requires_approval set not null;

drop function if exists public.grant_created_persona_to_api_key(uuid, uuid, uuid);

create or replace function public.grant_created_persona_to_api_key(
  p_user_id uuid,
  p_api_key_id uuid,
  p_persona_id uuid
)
returns text[]
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_persona_ids uuid[];
  v_scopes text[];
  v_requires_approval boolean;
begin
  select key.persona_ids into v_persona_ids
  from public.user_api_keys as key
  where key.id = p_api_key_id and key.user_id = p_user_id and key.revoked_at is null
  for update;

  if not found then
    raise exception 'api key not found' using errcode = 'PT404';
  end if;

  if not exists (
    select 1 from public.personas as persona
    where persona.id = p_persona_id and persona.user_id = p_user_id
  ) then
    raise exception 'persona not found' using errcode = 'PT404';
  end if;

  with held as (
    select permission.persona_id, permission.scopes, permission.requires_approval
    from public.api_key_persona_permissions as permission
    where permission.api_key_id = p_api_key_id
      and permission.persona_id <> p_persona_id
      and (v_persona_ids is null or permission.persona_id = any (v_persona_ids))
  )
  select coalesce(array_agg(distinct granted.scope), '{}'::text[])
  into v_scopes
  from held
  cross join lateral unnest(held.scopes) as granted(scope)
  where not exists (
    select 1 from held as other where not (granted.scope = any (other.scopes))
  );

  select coalesce(bool_or(permission.requires_approval), true)
  into v_requires_approval
  from public.api_key_persona_permissions as permission
  where permission.api_key_id = p_api_key_id
    and permission.persona_id <> p_persona_id
    and (v_persona_ids is null or permission.persona_id = any (v_persona_ids));

  if v_scopes is null then
    v_scopes := '{}'::text[];
  end if;

  insert into public.api_key_persona_permissions (api_key_id, persona_id, scopes, requires_approval)
  values (p_api_key_id, p_persona_id, v_scopes, v_requires_approval)
  on conflict (api_key_id, persona_id) do update
    set scopes = excluded.scopes,
        requires_approval = excluded.requires_approval;

  update public.user_api_keys as key
  set persona_ids = array_append(key.persona_ids, p_persona_id)
  where key.id = p_api_key_id
    and key.persona_ids is not null
    and not (p_persona_id = any (key.persona_ids));

  return v_scopes;
end;
$$;

revoke execute on function public.grant_created_persona_to_api_key(uuid, uuid, uuid) from public;
revoke execute on function public.grant_created_persona_to_api_key(uuid, uuid, uuid) from anon;
revoke execute on function public.grant_created_persona_to_api_key(uuid, uuid, uuid) from authenticated;
grant execute on function public.grant_created_persona_to_api_key(uuid, uuid, uuid) to service_role;
