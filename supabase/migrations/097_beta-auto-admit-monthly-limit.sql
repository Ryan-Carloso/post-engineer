create or replace function public.beta_seats_taken()
returns integer
language sql
stable
set search_path = public
as $$
  select count(*)::integer
  from public.user_profiles
  where subscription_status = 'beta' and access_until > now();
$$;

create or replace function public.admit_beta_seat()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.subscription_status is not null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('beta_seats'));
  if public.beta_seats_taken() < 30 then
    new.subscription_status := 'beta';
    new.access_until := '2099-01-01T00:00:00Z';
  end if;
  return new;
end;
$$;

drop trigger if exists user_profiles_admit_beta_seat on public.user_profiles;
create trigger user_profiles_admit_beta_seat
  before insert on public.user_profiles
  for each row execute function public.admit_beta_seat();

do $$
declare
  v_free integer;
begin
  perform pg_advisory_xact_lock(hashtext('beta_seats'));
  v_free := 30 - public.beta_seats_taken();
  if v_free > 0 then
    update public.user_profiles
    set subscription_status = 'beta', access_until = '2099-01-01T00:00:00Z'
    where id in (
      select id
      from public.user_profiles
      where subscription_status is null
      order by created_at, id
      limit v_free
    );
  end if;
end $$;

create or replace function public.monthly_published_posts(p_user_id uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer
  from public.publish_ledger
  where user_id = p_user_id
    and status in ('published', 'in_progress')
    and created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc';
$$;

do $$
begin
  revoke execute on function public.beta_seats_taken() from public;
  revoke execute on function public.admit_beta_seat() from public;
  revoke execute on function public.monthly_published_posts(uuid) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.beta_seats_taken() from anon;
    revoke execute on function public.admit_beta_seat() from anon;
    revoke execute on function public.monthly_published_posts(uuid) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.beta_seats_taken() from authenticated;
    revoke execute on function public.admit_beta_seat() from authenticated;
    revoke execute on function public.monthly_published_posts(uuid) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.beta_seats_taken() to service_role;
    grant execute on function public.monthly_published_posts(uuid) to service_role;
  end if;
end $$;
