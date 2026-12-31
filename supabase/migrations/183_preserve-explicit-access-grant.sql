create or replace function public.admit_beta_seat()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op <> 'INSERT' or new.access_until is distinct from now() then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtext('beta_seats'));
  if public.beta_seats_taken() < 30 then
    new.access_until := '2099-01-01T00:00:00Z';
  end if;
  return new;
end;
$$;

do $$
begin
  revoke execute on function public.admit_beta_seat() from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.admit_beta_seat() from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.admit_beta_seat() from authenticated;
  end if;
end $$;
