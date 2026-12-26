create index if not exists publish_ledger_user_month_idx
  on public.publish_ledger (user_id, created_at)
  where status in ('published', 'in_progress');
