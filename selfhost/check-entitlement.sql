do $$
declare
  v_count integer;
  v_cfg text;
  v_acl text;
begin
  select count(*) into v_count
  from public.user_profiles
  where id in (
      '11111111-1111-1111-1111-111111111111',
      '22222222-2222-2222-2222-222222222222',
      '33333333-3333-3333-3333-333333333333'
    )
    and subscription_status = 'beta'
    and access_until = timestamptz '2099-01-01T00:00:00Z';
  if v_count <> 3 then
    raise exception 'existing profiles were not entitled: %', v_count;
  end if;

  insert into public.user_profiles (id, subscription_status, access_until)
  values ('44444444-4444-4444-4444-444444444444', 'paused', now());

  select count(*) into v_count
  from public.user_profiles
  where id = '44444444-4444-4444-4444-444444444444'
    and subscription_status = 'beta'
    and access_until = timestamptz '2099-01-01T00:00:00Z';
  if v_count <> 1 then
    raise exception 'a new profile was not entitled';
  end if;

  if not exists (
    select 1
    from pg_trigger
    where tgname = 'user_profiles_admit_beta_seat'
      and tgrelid = 'public.user_profiles'::regclass
      and not tgisinternal
  ) then
    raise exception 'admit_beta_seat trigger is missing';
  end if;

  select p.proconfig::text, p.proacl::text
    into v_cfg, v_acl
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'admit_beta_seat';

  if v_cfg is null or position('search_path=public' in v_cfg) = 0 then
    raise exception 'admit_beta_seat search_path changed: %', v_cfg;
  end if;
  if v_acl is null then
    raise exception 'admit_beta_seat grants fell back to the public default';
  end if;
  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    cross join lateral aclexplode(p.proacl) acl
    where n.nspname = 'public'
      and p.proname = 'admit_beta_seat'
      and acl.grantee = 0
      and acl.privilege_type = 'EXECUTE'
  ) then
    raise exception 'public can execute admit_beta_seat';
  end if;
  if has_function_privilege('anon', 'public.admit_beta_seat()', 'execute') then
    raise exception 'anon can execute admit_beta_seat';
  end if;
  if has_function_privilege('authenticated', 'public.admit_beta_seat()', 'execute') then
    raise exception 'authenticated can execute admit_beta_seat';
  end if;
end
$$;
