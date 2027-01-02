// GENERATED FILE — do not edit by hand.
// Source: supabase/migrations/*.sql (columns added by `alter table ... add column` and renamed by `rename column`, tables removed by `drop table`).
// Regenerate: node apps/web/scripts/generate-schema-expectations.mjs

export const REQUIRED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  mcp_oauth_clients: ['approved_at'],
  mcp_oauth_refresh_tokens: ['client_id', 'consumed_at', 'created_at', 'expires_at', 'family_id', 'resource', 'scope', 'user_id'],
  oauth_states: ['code_verifier', 'encrypted_context', 'pending_blogs', 'pending_tokens'],
  persona_bible_versions: ['origin', 'proposal_id'],
  personas: ['ai_label', 'bible', 'bible_updated_at', 'identity_card'],
  post_metrics: ['age_seconds', 'analytics_end_date', 'analytics_start_date', 'analytics_status', 'analytics_views', 'average_view_duration_seconds', 'average_view_percentage', 'content_type', 'engaged_views', 'persona_id', 'prompt_ref', 'prompt_version_id'],
  post_metrics_latest: ['last_attempt_at', 'last_attempt_reason'],
  prompt_versions: ['kind'],
  publish_ledger: ['claimed_at'],
  scheduled_posts: ['created_by_api_key_id', 'description', 'dispatch_at', 'dispatch_hops', 'dispatch_set_at', 'dispatch_version', 'experiment_assignment_id', 'first_comment', 'media_claimed_at', 'media_content_type', 'media_expires_at', 'media_kind', 'media_ref', 'media_refs', 'prompt_ref', 'prompt_version_id', 'publish_attempts', 'publish_not_before', 'publish_outcomes', 'schedule_mode', 'script', 'script_id', 'thumbnail_upload_id', 'title', 'updated_by_api_key_id', 'youtube_privacy', 'youtube_tags'],
  schedules: ['blogger_account_ids', 'devto_account_ids', 'facebook_account_ids', 'fanvue_account_ids', 'ghost_account_ids', 'hashnode_account_ids', 'mastodon_account_ids', 'pinterest_account_ids', 'pinterest_board_id', 'publish_mode', 'telegram_account_ids', 'threads_account_ids', 'threespeak_account_ids', 'tumblr_account_ids', 'wordpress_account_ids'],
  social_accounts: ['needs_reconnect', 'pinterest_board_id', 'pinterest_board_name'],
  user_profiles: ['access_before_pause', 'access_paused_at', 'access_until', 'activity_hook_at', 'comments_checked_at', 'metrics_alarm_at', 'metrics_alarm_fired_at', 'metrics_alarm_set_at', 'metrics_alarm_version'],
  user_prompts: ['kind', 'verified'],
  video_scripts: ['prompt_ref', 'sources', 'sources_verified_at'],
};
