create or replace function public.admit_beta_seat()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.subscription_status := 'beta';
  new.access_until := '2099-01-01T00:00:00Z';
  return new;
end;
$$;

drop trigger if exists user_profiles_admit_beta_seat on public.user_profiles;
create trigger user_profiles_admit_beta_seat
  before insert on public.user_profiles
  for each row execute function public.admit_beta_seat();

update public.user_profiles
set subscription_status = 'beta',
    access_until = '2099-01-01T00:00:00Z'
where subscription_status is distinct from 'beta'
   or access_until is distinct from timestamptz '2099-01-01T00:00:00Z';
