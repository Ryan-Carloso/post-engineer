-- Cap the scheduler RPCs at a 30s statement timeout (issue #873). An unbounded
-- query holds a Supavisor pool connection indefinitely; the cap turns it into
-- a 30s failure instead. Per-function ALTER ... SET persists, is idempotent,
-- and does not touch the function bodies or their grants.
alter function public.claim_next_publish_slot(timestamptz, interval) set statement_timeout = '30s';
alter function public.expire_inactive_ready_slots(timestamptz, integer) set statement_timeout = '30s';
alter function public.find_post_metrics_due(timestamptz, integer) set statement_timeout = '30s';
alter function public.find_post_metrics_daily_due(timestamptz, integer) set statement_timeout = '30s';
alter function public.try_acquire_scheduler_lease(text, integer, text) set statement_timeout = '30s';
