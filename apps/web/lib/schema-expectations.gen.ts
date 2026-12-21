// GENERATED FILE — do not edit by hand.
// Source: supabase/migrations/*.sql (columns added by `alter table ... add column` and renamed by `rename column`, tables removed by `drop table`).
// Regenerate: node apps/web/scripts/generate-schema-expectations.mjs

export const REQUIRED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  mcp_oauth_refresh_tokens: ['client_id', 'consumed_at', 'created_at', 'expires_at', 'resource', 'scope', 'user_id'],
  oauth_states: ['code_verifier', 'encrypted_context', 'pending_blogs', 'pending_tokens'],
  persona_pipeline_items: ['claim_token', 'legacy_post_id', 'parent_item_id', 'pipeline_id'],
  persona_pipelines: ['is_default', 'name', 'slug'],
  personas: ['ai_label', 'identity_card', 'personality_updated_at', 'personality_version'],
  post_metrics: ['age_seconds', 'analytics_end_date', 'analytics_start_date', 'analytics_status', 'analytics_views', 'average_view_duration_seconds', 'average_view_percentage', 'content_type', 'engaged_views', 'persona_id', 'prompt_version_id'],
  prompt_versions: ['kind'],
  scheduled_posts: ['created_by_api_key_id', 'description', 'dispatch_at', 'dispatch_hops', 'dispatch_set_at', 'dispatch_version', 'experiment_assignment_id', 'first_comment', 'media_claimed_at', 'media_content_type', 'media_expires_at', 'media_kind', 'media_ref', 'prompt_version_id', 'publish_attempts', 'publish_not_before', 'publish_outcomes', 'script', 'script_id', 'thumbnail_upload_id', 'title', 'updated_by_api_key_id', 'youtube_privacy', 'youtube_tags'],
  schedules: ['blogger_account_ids', 'devto_account_ids', 'facebook_account_ids', 'fanvue_account_ids', 'ghost_account_ids', 'hashnode_account_ids', 'mastodon_account_ids', 'pinterest_account_ids', 'pinterest_board_id', 'publish_mode', 'rumble_account_ids', 'telegram_account_ids', 'threads_account_ids', 'threespeak_account_ids', 'tumblr_account_ids', 'wordpress_account_ids'],
  social_accounts: ['encrypted_rumble_live_connection', 'needs_reconnect'],
  user_profiles: ['access_until', 'activity_hook_at', 'metrics_alarm_at', 'metrics_alarm_fired_at', 'metrics_alarm_set_at', 'metrics_alarm_version'],
  user_prompts: ['kind', 'verified'],
  video_scripts: ['sources', 'sources_verified_at'],
};
