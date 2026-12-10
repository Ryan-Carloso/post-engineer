drop function if exists public.grant_created_persona_to_api_key(uuid, uuid, uuid);

create or replace function public.grant_created_persona_to_api_key(
  p_user_id uuid,
  p_api_key_id uuid,
  p_persona_id uuid
)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_persona_ids uuid[];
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

  update public.user_api_keys as key
  set persona_ids = array_append(key.persona_ids, p_persona_id)
  where key.id = p_api_key_id
    and key.persona_ids is not null
    and not (p_persona_id = any (key.persona_ids));
end;
$$;

revoke execute on function public.grant_created_persona_to_api_key(uuid, uuid, uuid) from public;
revoke execute on function public.grant_created_persona_to_api_key(uuid, uuid, uuid) from anon;
revoke execute on function public.grant_created_persona_to_api_key(uuid, uuid, uuid) from authenticated;
grant execute on function public.grant_created_persona_to_api_key(uuid, uuid, uuid) to service_role;

update public.user_api_keys as key
set approval_mode = 'approval'
where key.approval_mode <> 'approval'
  and exists (
    select 1
    from public.api_key_persona_permissions as permission
    where permission.api_key_id = key.id
      and (
        permission.requires_approval
        or not ('scripts:create' = any (permission.scopes))
        or not ('videos:upload' = any (permission.scopes))
        or not ('approve' = any (permission.scopes))
        or not ('schedule' = any (permission.scopes))
        or not ('publish' = any (permission.scopes))
      )
  );

drop table if exists public.api_key_persona_permissions;
