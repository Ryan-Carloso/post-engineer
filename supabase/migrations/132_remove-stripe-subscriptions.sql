-- Forward-only: user_billing_links is dropped, not migrated. Export it before deploy:
--   pg_dump --data-only --table=public.user_billing_links > user_billing_links.sql
drop function if exists public.apply_subscription_access(text, text, text, timestamptz);
drop function if exists public.link_stripe_customer(uuid, text);
drop table if exists public.user_billing_links;

create or replace function public.beta_seats_taken()
returns integer
language sql
stable
set search_path = public
as $$
  select count(*)::integer
  from public.user_profiles
  where access_until > now();
$$;

create or replace function public.admit_beta_seat()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.access_until is not null and new.access_until > now() then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('beta_seats'));
  if public.beta_seats_taken() < 30 then
    new.access_until := '2099-01-01T00:00:00Z';
  end if;
  return new;
end;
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
  set access_until = now()
  where id = p_user_id
  returning id into v_user_id;

  if v_user_id is null then
    raise exception 'revoke_access: no profile for user %', p_user_id
      using errcode = '23503';
  end if;

  return v_user_id;
end $$;

alter table public.user_profiles
  drop constraint if exists user_profiles_subscription_status_check;
alter table public.user_profiles
  drop column if exists subscription_status;

do $$
begin
  revoke execute on function public.beta_seats_taken() from public;
  revoke execute on function public.admit_beta_seat() from public;
  revoke execute on function public.revoke_access(uuid) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.beta_seats_taken() from anon;
    revoke execute on function public.admit_beta_seat() from anon;
    revoke execute on function public.revoke_access(uuid) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.beta_seats_taken() from authenticated;
    revoke execute on function public.admit_beta_seat() from authenticated;
    revoke execute on function public.revoke_access(uuid) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.beta_seats_taken() to service_role;
    grant execute on function public.revoke_access(uuid) to service_role;
  end if;
end $$;
