create or replace function public.find_zombie_schedule_candidates(p_cutoff timestamptz)
returns table (
  schedule_id uuid,
  user_id uuid,
  generation_id text,
  tokens_spent numeric,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    s.id,
    s.user_id,
    ('batch:' || s.id::text),
    (
      select max(abs(t.amount))
      from public.token_transactions t
      where t.user_id = s.user_id
        and t.generation_id = 'batch:' || s.id::text
    ),
    s.created_at
  from public.schedules s
  where s.created_at < p_cutoff
    and not exists (
      select 1 from public.scheduled_posts sp where sp.schedule_id = s.id
    )
    and not exists (
      select 1 from public.video_generations v
      where v.user_id = s.user_id
        and v.generation_id like 'batch:' || s.id::text || '%'
    )
    and exists (
      select 1 from public.token_transactions t
      where t.user_id = s.user_id
        and t.generation_id = 'batch:' || s.id::text
    );
$$;

create or replace function public.find_stuck_generations(p_cutoff timestamptz)
returns table (
  generation_pk uuid,
  user_id uuid,
  generation_id text,
  engine_task_id text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    v.id,
    v.user_id,
    v.generation_id,
    v.engine_task_id,
    v.created_at
  from public.video_generations v
  where v.status in ('pending', 'running')
    and v.created_at < p_cutoff
    and v.tokens_refunded = false;
$$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke execute on function public.find_zombie_schedule_candidates(timestamptz) from public;
    revoke execute on function public.find_stuck_generations(timestamptz) from public;
    grant execute on function public.find_zombie_schedule_candidates(timestamptz) to service_role;
    grant execute on function public.find_stuck_generations(timestamptz) to service_role;
  end if;
end
$$;

create or replace function public.schedule_billing_reconcile()
returns boolean
language plpgsql
as $$
declare
  base_url text := current_setting('app.cron_base_url', true);
  cron_secret text := current_setting('app.cron_secret', true);
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron')
     or not exists (select 1 from pg_available_extensions where name = 'pg_net') then
    raise notice 'billing-reconcile: pg_cron/pg_net not available; daily schedule skipped (fallback in the PR description)';
    return false;
  end if;
  if base_url is null or base_url = '' or cron_secret is null or cron_secret = '' then
    raise notice 'billing-reconcile: app.cron_base_url/app.cron_secret not set; daily schedule skipped';
    return false;
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    create extension pg_cron;
  end if;
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    create extension pg_net;
  end if;
  perform cron.unschedule('billing-reconcile-daily');
  perform cron.schedule(
    'billing-reconcile-daily',
    '0 3 * * *',
    format(
      'select net.http_post(url := %L, headers := %L::jsonb, body := %L::jsonb)',
      base_url || '/api/cron/billing-reconcile',
      jsonb_build_object(
        'Authorization', 'Bearer ' || cron_secret,
        'Content-Type', 'application/json'
      )::text,
      '{}'
    )
  );
  raise notice 'billing-reconcile: daily pg_cron job scheduled';
  return true;
end;
$$;

do $$
begin
  perform public.schedule_billing_reconcile();
end
$$;
