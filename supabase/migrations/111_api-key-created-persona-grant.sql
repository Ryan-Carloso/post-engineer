-- An API key may always create personas. The persona it creates joins the
-- key's own scope and receives the permissions the key already holds on its
-- other personas. When those differ, only the permissions held on all of them
-- are copied, so creating a persona never widens what the key may do. The key
-- row is locked, so two creations by one key cannot lose each other's persona.
-- Service role only. Idempotent.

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
    select permission.persona_id, permission.scopes
    from public.api_key_persona_permissions as permission
    where permission.api_key_id = p_api_key_id
      and permission.persona_id <> p_persona_id
      and (v_persona_ids is null or permission.persona_id = any (v_persona_ids))
  )
  select coalesce(array_agg(distinct granted.scope), '{}'::text[]) into v_scopes
  from held
  cross join lateral unnest(held.scopes) as granted(scope)
  where not exists (
    select 1 from held as other where not (granted.scope = any (other.scopes))
  );

  insert into public.api_key_persona_permissions (api_key_id, persona_id, scopes)
  values (p_api_key_id, p_persona_id, v_scopes)
  on conflict (api_key_id, persona_id) do update set scopes = excluded.scopes;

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
