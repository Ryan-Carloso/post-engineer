create table if not exists public.mcp_oauth_refresh_tokens (
  jti text not null primary key,
  user_id uuid not null,
  client_id text not null,
  resource text not null,
  scope text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'mcp_oauth_refresh_tokens'
      and column_name = 'user_id'
  ) then
    execute 'alter table public.mcp_oauth_refresh_tokens add column user_id uuid';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'mcp_oauth_refresh_tokens'
      and column_name = 'client_id'
  ) then
    execute 'alter table public.mcp_oauth_refresh_tokens add column client_id text';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'mcp_oauth_refresh_tokens'
      and column_name = 'resource'
  ) then
    execute 'alter table public.mcp_oauth_refresh_tokens add column resource text';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'mcp_oauth_refresh_tokens'
      and column_name = 'scope'
  ) then
    execute 'alter table public.mcp_oauth_refresh_tokens add column scope text';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'mcp_oauth_refresh_tokens'
      and column_name = 'expires_at'
  ) then
    execute 'alter table public.mcp_oauth_refresh_tokens add column expires_at timestamptz';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'mcp_oauth_refresh_tokens'
      and column_name = 'consumed_at'
  ) then
    execute 'alter table public.mcp_oauth_refresh_tokens add column consumed_at timestamptz';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'mcp_oauth_refresh_tokens'
      and column_name = 'created_at'
  ) then
    execute 'alter table public.mcp_oauth_refresh_tokens add column created_at timestamptz not null default now()';
  end if;
end $$;

alter table public.mcp_oauth_refresh_tokens enable row level security;

create or replace function public.register_mcp_refresh_token(
  p_jti text,
  p_user_id uuid,
  p_client_id text,
  p_resource text,
  p_scope text,
  p_expires_at timestamptz
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.mcp_oauth_refresh_tokens (jti, user_id, client_id, resource, scope, expires_at)
  values (p_jti, p_user_id, p_client_id, p_resource, p_scope, p_expires_at)
  on conflict (jti) do nothing;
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
begin
  update public.mcp_oauth_refresh_tokens
  set consumed_at = now()
  where jti = p_old_jti
    and user_id = p_user_id
    and client_id = p_client_id
    and consumed_at is null
    and expires_at > now();
  if not found then
    return false;
  end if;
  insert into public.mcp_oauth_refresh_tokens (jti, user_id, client_id, resource, scope, expires_at)
  values (p_new_jti, p_user_id, p_client_id, p_resource, p_scope, p_expires_at)
  on conflict (jti) do nothing;
  return true;
end;
$$;

do $$
begin
  revoke execute on function public.register_mcp_refresh_token(text, uuid, text, text, text, timestamptz) from public;
  revoke execute on function public.rotate_mcp_refresh_token(text, text, uuid, text, text, text, timestamptz) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.register_mcp_refresh_token(text, uuid, text, text, text, timestamptz) from anon;
    revoke execute on function public.rotate_mcp_refresh_token(text, text, uuid, text, text, text, timestamptz) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.register_mcp_refresh_token(text, uuid, text, text, text, timestamptz) from authenticated;
    revoke execute on function public.rotate_mcp_refresh_token(text, text, uuid, text, text, text, timestamptz) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.register_mcp_refresh_token(text, uuid, text, text, text, timestamptz) to service_role;
    grant execute on function public.rotate_mcp_refresh_token(text, text, uuid, text, text, text, timestamptz) to service_role;
  end if;
end $$;
