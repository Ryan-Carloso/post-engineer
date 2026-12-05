do $$
begin
  begin
    if exists (select 1 from cron.job where jobname = 'post-metrics-hourly') then
      perform cron.unschedule('post-metrics-hourly');
      raise notice 'unscheduled pg_cron job post-metrics-hourly';
    end if;
  exception when undefined_table or undefined_object then
    raise notice 'pg_cron not available; post-metrics-hourly unschedule skipped';
  end;
  begin
    if exists (select 1 from cron.job where jobname = 'billing-reconcile-daily') then
      perform cron.unschedule('billing-reconcile-daily');
      raise notice 'unscheduled pg_cron job billing-reconcile-daily';
    end if;
  exception when undefined_table or undefined_object then
    raise notice 'pg_cron not available; billing-reconcile-daily unschedule skipped';
  end;
end $$;

drop function if exists public.schedule_post_metrics();
drop function if exists public.schedule_billing_reconcile();

create table if not exists public.scheduler_leases (
  job text primary key,
  lease_until timestamptz not null,
  holder text not null,
  last_success_at timestamptz
);
alter table public.scheduler_leases enable row level security;

create or replace function public.try_acquire_scheduler_lease(
  p_job text,
  p_ttl_seconds integer,
  p_holder text
)
returns boolean
language plpgsql
as $$
begin
  insert into public.scheduler_leases (job, lease_until, holder)
  values (p_job, now() + make_interval(secs => p_ttl_seconds), p_holder)
  on conflict (job) do update
    set lease_until = excluded.lease_until,
        holder = excluded.holder
    where public.scheduler_leases.lease_until <= now();
  return found;
end;
$$;

create or replace function public.get_scheduler_last_success(p_job text)
returns timestamptz
language sql
stable
as $$
  select last_success_at from public.scheduler_leases where job = p_job;
$$;

create or replace function public.record_scheduler_success(p_job text)
returns void
language sql
as $$
  update public.scheduler_leases set last_success_at = now() where job = p_job;
$$;

do $$
begin
  revoke execute on function public.try_acquire_scheduler_lease(text, integer, text) from public;
  revoke execute on function public.get_scheduler_last_success(text) from public;
  revoke execute on function public.record_scheduler_success(text) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function public.try_acquire_scheduler_lease(text, integer, text) from anon;
    revoke execute on function public.get_scheduler_last_success(text) from anon;
    revoke execute on function public.record_scheduler_success(text) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke execute on function public.try_acquire_scheduler_lease(text, integer, text) from authenticated;
    revoke execute on function public.get_scheduler_last_success(text) from authenticated;
    revoke execute on function public.record_scheduler_success(text) from authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.try_acquire_scheduler_lease(text, integer, text) to service_role;
    grant execute on function public.get_scheduler_last_success(text) to service_role;
    grant execute on function public.record_scheduler_success(text) to service_role;
  end if;
end $$;
