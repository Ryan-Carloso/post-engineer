do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'mcp_oauth_clients' and column_name = 'approved_at'
  ) then
    alter table public.mcp_oauth_clients add column approved_at timestamptz;
    update public.mcp_oauth_clients set approved_at = created_at;
  end if;
end $$;

create index if not exists mcp_oauth_clients_unapproved_idx
  on public.mcp_oauth_clients (created_at)
  where approved_at is null;

create or replace function public.register_mcp_client(
  p_client_id text,
  p_client_name text,
  p_redirect_uris text[]
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.mcp_oauth_clients
  where client_id in (
    select c.client_id
    from public.mcp_oauth_clients c
    where c.approved_at is null
      and c.created_at < now() - interval '7 days'
    order by c.created_at
    limit 500
    for update skip locked
  );
  insert into public.mcp_oauth_clients (client_id, client_name, redirect_uris)
  values (p_client_id, p_client_name, p_redirect_uris);
end;
$$;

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
  update public.mcp_oauth_clients
  set approved_at = now()
  where client_id = p_client_id and approved_at is null;
  return true;
end;
$$;

revoke execute on function public.register_mcp_client(text, text, text[]) from public;
revoke execute on function public.register_mcp_client(text, text, text[]) from anon;
revoke execute on function public.register_mcp_client(text, text, text[]) from authenticated;
grant execute on function public.register_mcp_client(text, text, text[]) to service_role;
revoke execute on function public.redeem_mcp_authorization_code(text, uuid, text, text, text, text, timestamptz) from public;
revoke execute on function public.redeem_mcp_authorization_code(text, uuid, text, text, text, text, timestamptz) from anon;
revoke execute on function public.redeem_mcp_authorization_code(text, uuid, text, text, text, text, timestamptz) from authenticated;
grant execute on function public.redeem_mcp_authorization_code(text, uuid, text, text, text, text, timestamptz) to service_role;
