alter table public.user_profiles
  add column if not exists access_paused_at timestamptz,
  add column if not exists access_before_pause timestamptz;

create or replace function public.beta_seats_taken()
returns integer
language sql
stable
set search_path = public
as $$
  select count(*)::integer
  from public.user_profiles
  where access_until > now()
    or (access_paused_at = access_until and access_before_pause > now());
$$;

create or replace function public.revoke_access(p_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
begin
  update public.user_profiles
  set access_until = now(),
      access_paused_at = null,
      access_before_pause = null
  where id = p_user_id
  returning id into v_user_id;

  if v_user_id is null then
    raise exception 'revoke_access: no profile for user %', p_user_id
      using errcode = '23503';
  end if;

  return v_user_id;
end;
$$;

create or replace function public.pause_access(p_user_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_paused_at timestamptz := now();
begin
  update public.user_profiles
  set access_before_pause = case
        when access_paused_at = access_until then access_before_pause
        else access_until
      end,
      access_paused_at = v_paused_at,
      access_until = v_paused_at
  where id = p_user_id;

  if not found then
    return null;
  end if;
  return v_paused_at;
end;
$$;

create or replace function public.resume_access(p_user_id uuid, p_paused_at timestamptz default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.user_profiles
  set access_until = access_before_pause,
      access_paused_at = null,
      access_before_pause = null
  where id = p_user_id
    and access_paused_at = access_until
    and (p_paused_at is null or access_paused_at = p_paused_at);
  return found;
end;
$$;

revoke execute on function public.revoke_access(uuid) from public;
revoke execute on function public.revoke_access(uuid) from anon;
revoke execute on function public.revoke_access(uuid) from authenticated;
grant execute on function public.revoke_access(uuid) to service_role;
revoke execute on function public.beta_seats_taken() from public;
revoke execute on function public.beta_seats_taken() from anon;
revoke execute on function public.beta_seats_taken() from authenticated;
grant execute on function public.beta_seats_taken() to service_role;
revoke execute on function public.pause_access(uuid) from public;
revoke execute on function public.pause_access(uuid) from anon;
revoke execute on function public.pause_access(uuid) from authenticated;
grant execute on function public.pause_access(uuid) to service_role;
revoke execute on function public.resume_access(uuid, timestamptz) from public;
revoke execute on function public.resume_access(uuid, timestamptz) from anon;
revoke execute on function public.resume_access(uuid, timestamptz) from authenticated;
grant execute on function public.resume_access(uuid, timestamptz) to service_role;
