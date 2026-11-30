-- Missing indexes behind the scheduler lookups (issue #873).
-- claim_next_publish_slot and expire_inactive_ready_slots filter
-- scheduled_posts on status + slot_at; find_post_metrics_due and
-- find_post_metrics_daily_due filter on status + published_at. Plain
-- CREATE INDEX: no repo migration uses CONCURRENTLY, the tables are small
-- and the beta has zero real users.
create index if not exists scheduled_posts_status_slot_at_idx
  on public.scheduled_posts (status, slot_at);
create index if not exists scheduled_posts_status_published_at_idx
  on public.scheduled_posts (status, published_at);
