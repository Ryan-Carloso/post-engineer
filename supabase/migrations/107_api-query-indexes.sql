-- ============================================================================
-- Migration 107 — Missing indexes behind the per-user API lookups.
-- ----------------------------------------------------------------------------
-- Every route traced in this audit filters user-owned tables user-first
-- (eq user_id / owner_id), but the chain carried no user-first index on
-- scheduled_posts (besides the partial pipeline one), personas, schedules,
-- user_api_keys or post_metrics window reads — each of those queries fell
-- back to a scan of the whole table. This adds the index behind each one.
--
-- Plain CREATE INDEX: no repo migration uses CONCURRENTLY, the tables are
-- small and the beta has zero real users. Idempotent (IF NOT EXISTS).
-- ============================================================================

-- schedule/status runs six user-first reads per poll: upcoming, awaiting,
-- recent, publishing, hasAnyPost and the awaiting count, all
-- (user_id, IN status, slot_at range/order). (user_id, status, slot_at)
-- serves all six; it also bounds the metrics coverage lookup
-- (user_id, status = 'published', published_at range) to the user's rows,
-- which then sort the small remainder.
create index if not exists scheduled_posts_user_status_slot_at_idx
  on public.scheduled_posts (user_id, status, slot_at);

-- experiments/read-comparison filters (user_id, slot_at range) with no
-- status bound and orders by slot_at, which (user_id, status, slot_at)
-- cannot serve past the user prefix.
create index if not exists scheduled_posts_user_slot_at_idx
  on public.scheduled_posts (user_id, slot_at);

-- persona deletion, schedule deletion and publish-existing read and count
-- slots by schedule_id (with status / user_id alongside); replay orders
-- them by slot_at. No index led with schedule_id before this one.
create index if not exists scheduled_posts_schedule_status_user_idx
  on public.scheduled_posts (schedule_id, status, user_id);

-- persona/list, api-keys key-input and every id+owner persona check read
-- personas by user_id; the table only carried its primary key.
create index if not exists personas_user_id_idx
  on public.personas (user_id);

-- schedule list reads a user's schedules ordered by created_at; persona
-- deletion and near-duplicate copy look them up by (persona_id, user_id),
-- which the user_id prefix of this index bounds.
create index if not exists schedules_user_created_idx
  on public.schedules (user_id, created_at desc);

-- the token-refresh sweep lists accounts by provider IN list with
-- token_expires_at in a window ordered by token_expires_at, id, plus a
-- limit. The unique (user_id, provider, provider_account_id) cannot lead
-- with provider.
create index if not exists social_accounts_provider_expires_idx
  on public.social_accounts (provider, token_expires_at, id);

-- api-key auth runs on every MCP/API request: eq key_hash is revoked_at
-- is null. Partial so revoked keys cost nothing and the predicate still
-- matches the query exactly.
create index if not exists user_api_keys_key_hash_idx
  on public.user_api_keys (key_hash)
  where revoked_at is null;

-- api-keys list reads a user's keys ordered by created_at desc; the table
-- only carried its primary key and the (now added) key_hash index above.
create index if not exists user_api_keys_user_created_idx
  on public.user_api_keys (user_id, created_at desc);

-- metrics rows: GET /api/metrics (user_id, metrics_window, collected_at
-- desc), coverage and experiments (user_id, metrics_window, persona IN,
-- collected_at desc). The existing (user_id, collected_at desc) does not
-- lead with the window.
create index if not exists post_metrics_user_window_collected_idx
  on public.post_metrics (user_id, metrics_window, collected_at desc);

-- retention-curve reads one video's rows by
-- (user_id, provider, account_id, external_id).
create index if not exists post_metrics_user_provider_account_external_idx
  on public.post_metrics (user_id, provider, account_id, external_id);

-- last-24h reads a user's daily readings by collected_at window ordered by
-- collected_at desc. The existing (user_id, snapshot_date desc) indexes a
-- different column than the one filtered and ordered.
create index if not exists post_metrics_daily_user_collected_idx
  on public.post_metrics_daily (user_id, collected_at desc);
