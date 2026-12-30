alter table public.mcp_oauth_refresh_tokens
  add column if not exists family_id text;

create index if not exists mcp_oauth_refresh_tokens_user_client_idx
  on public.mcp_oauth_refresh_tokens (user_id, client_id);

create table if not exists public.mcp_oauth_used_codes (
  jti text not null primary key,
  user_id uuid not null,
  used_at timestamptz not null default now()
);

create index if not exists mcp_oauth_used_codes_used_at_idx
  on public.mcp_oauth_used_codes (used_at);

create index if not exists mcp_oauth_used_codes_user_idx
  on public.mcp_oauth_used_codes (user_id);

alter table public.mcp_oauth_used_codes enable row level security;
revoke all on table public.mcp_oauth_used_codes from public, anon, authenticated;
grant select, insert, delete on table public.mcp_oauth_used_codes to service_role;

create or replace function public.redeem_mcp_authorization_code(
  p_code_jti text,
  p_user_id uuid,
  p_client_id text,
  p_resource text,
  p_scope text,
  p_refresh_jti text,
  p_refresh_expires_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used_at timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_client_id, 0));
  delete from public.mcp_oauth_used_codes where used_at < now() - interval '1 day';
  insert into public.mcp_oauth_used_codes (jti, user_id)
  values (p_code_jti, p_user_id)
  on conflict (jti) do nothing;
  if not found then
    select used_at into v_used_at from public.mcp_oauth_used_codes where jti = p_code_jti;
    if v_used_at < now() - interval '1 minute' then
      delete from public.mcp_oauth_refresh_tokens
      where user_id = p_user_id and client_id = p_client_id and family_id = p_code_jti;
    end if;
    return false;
  end if;
  if p_refresh_jti is not null then
    insert into public.mcp_oauth_refresh_tokens (jti, user_id, client_id, resource, scope, expires_at, family_id)
    values (p_refresh_jti, p_user_id, p_client_id, p_resource, p_scope, p_refresh_expires_at, p_code_jti);
  end if;
  return true;
end;
$$;

create or replace function public.rotate_mcp_refresh_token(
  p_old_jti text,
  p_new_jti text,
  p_user_id uuid,
  p_client_id text,
  p_resource text,
  p_scope text,
  p_expires_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token public.mcp_oauth_refresh_tokens%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_client_id, 0));
  select * into v_token
  from public.mcp_oauth_refresh_tokens
  where jti = p_old_jti and user_id = p_user_id and client_id = p_client_id
  for update;
  if not found then
    return false;
  end if;
  if v_token.consumed_at is not null then
    if v_token.consumed_at < now() - interval '1 minute' then
      delete from public.mcp_oauth_refresh_tokens
      where user_id = p_user_id and client_id = p_client_id
        and (v_token.family_id is null or family_id = v_token.family_id);
    end if;
    return false;
  end if;
  if v_token.expires_at <= now() then
    return false;
  end if;
  update public.mcp_oauth_refresh_tokens
  set consumed_at = now(), family_id = coalesce(family_id, jti)
  where jti = p_old_jti;
  insert into public.mcp_oauth_refresh_tokens (jti, user_id, client_id, resource, scope, expires_at, family_id)
  values (p_new_jti, p_user_id, p_client_id, p_resource, p_scope, p_expires_at, coalesce(v_token.family_id, v_token.jti));
  return true;
end;
$$;

create or replace function public.disconnect_mcp_client(p_user_id uuid, p_client_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_client_id, 0));
  delete from public.mcp_oauth_refresh_tokens
  where user_id = p_user_id and client_id = p_client_id;
  return found;
end;
$$;

revoke execute on function public.redeem_mcp_authorization_code(text, uuid, text, text, text, text, timestamptz) from public;
revoke execute on function public.redeem_mcp_authorization_code(text, uuid, text, text, text, text, timestamptz) from anon;
revoke execute on function public.redeem_mcp_authorization_code(text, uuid, text, text, text, text, timestamptz) from authenticated;
grant execute on function public.redeem_mcp_authorization_code(text, uuid, text, text, text, text, timestamptz) to service_role;
revoke execute on function public.rotate_mcp_refresh_token(text, text, uuid, text, text, text, timestamptz) from public;
revoke execute on function public.rotate_mcp_refresh_token(text, text, uuid, text, text, text, timestamptz) from anon;
revoke execute on function public.rotate_mcp_refresh_token(text, text, uuid, text, text, text, timestamptz) from authenticated;
grant execute on function public.rotate_mcp_refresh_token(text, text, uuid, text, text, text, timestamptz) to service_role;
revoke execute on function public.disconnect_mcp_client(uuid, text) from public;
revoke execute on function public.disconnect_mcp_client(uuid, text) from anon;
revoke execute on function public.disconnect_mcp_client(uuid, text) from authenticated;
grant execute on function public.disconnect_mcp_client(uuid, text) to service_role;
