create index if not exists scheduled_posts_user_status_slot_at_idx
  on public.scheduled_posts (user_id, status, slot_at);

create index if not exists scheduled_posts_user_slot_at_idx
  on public.scheduled_posts (user_id, slot_at);

create index if not exists scheduled_posts_schedule_status_user_idx
  on public.scheduled_posts (schedule_id, status, user_id);

create index if not exists personas_user_id_idx
  on public.personas (user_id);

create index if not exists schedules_user_created_idx
  on public.schedules (user_id, created_at desc);

create index if not exists social_accounts_provider_expires_idx
  on public.social_accounts (provider, token_expires_at, id);

create index if not exists user_api_keys_key_hash_idx
  on public.user_api_keys (key_hash)
  where revoked_at is null;

create index if not exists user_api_keys_user_created_idx
  on public.user_api_keys (user_id, created_at desc);

create index if not exists post_metrics_user_window_collected_idx
  on public.post_metrics (user_id, metrics_window, collected_at desc);

create index if not exists post_metrics_user_provider_account_external_idx
  on public.post_metrics (user_id, provider, account_id, external_id);

create index if not exists post_metrics_daily_user_collected_idx
  on public.post_metrics_daily (user_id, collected_at desc);
