import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRepoRoot } from '@/test/repo-root';
import { SCHEDULED_POST_STATUSES } from '@/lib/schedule-status';
import { SOCIAL_PROVIDERS } from '@/lib/providers/registry';
import { SCHEDULE_MODES, ScheduleRowSchema } from '@/lib/contracts/schedule';
import { PUBLISH_LEDGER_STATUSES } from '@/lib/upload/publish-ledger';
import { ANALYTICS_STATUSES, METRICS_WINDOWS } from '@/lib/metrics/metrics-query';
import { HISTORY_METRICS_WINDOWS } from '@/lib/contracts/metrics';
import { VIDEO_UPLOAD_STATUSES } from '@/lib/videos/signed-upload';
import { UPLOAD_CONTENT_TYPES } from '@/lib/contracts/videos';
import { SCHEDULED_MEDIA_KINDS } from '@/app/api/media/publish-existing/schema';
import { PROMPT_VISIBILITIES } from '@/lib/contracts/prompts';
import { PROMPT_VERSION_SOURCES } from '@/lib/contracts/experiments';
import { TOOL_CONFIG_SEARCH_TOOLS, TOOL_CONFIG_STOCK_SOURCES } from '@/lib/tool-config';
import { VIDEO_SCRIPT_STATUSES } from '@/lib/contracts/video-scripts';
import { PRIVACY_STATUSES } from '@/lib/types';
import { PERSONA_MEMORY_KINDS } from '@/lib/contracts/persona-memory';
import { PERSONA_BIBLE_AUTHORS, PERSONA_BIBLE_LAYERS, PERSONA_BIBLE_PROPOSAL_DECIDERS, PERSONA_BIBLE_PROPOSAL_STATUSES, PERSONA_BIBLE_VERSION_ORIGINS } from '@/lib/contracts/persona-bible';
import {
  POST_CAPTION_NO_VIDEO_STATUSES,
  POST_CAPTION_RETRY_STATUSES,
  POST_CAPTION_STATUSES,
} from '@/lib/post-captions/caption-schedule';
import { THUMBNAIL_TAG_KEYS, THUMBNAIL_TAG_SOURCES } from '@/lib/contracts/thumbnail-tags';
import {
  EXPERIMENT_ARMS,
  EXPERIMENT_METRIC_BY_VARIABLE,
  EXPERIMENT_METRICS,
  EXPERIMENT_PROVIDER,
  EXPERIMENT_STATUSES,
  EXPERIMENT_STOPPERS,
  EXPERIMENT_VARIABLES,
} from '@/lib/contracts/experiment-tests';
import { LIVE_DESTINATION_STATUSES, LIVE_SESSION_STATUSES } from '@/lib/contracts/live';
import { ACCOUNT_PROVIDERS, LIVE_PROVIDERS } from '@/lib/contracts/providers';
import { WHOP_CONNECTION_STATUSES, WHOP_CREATION_INTENT_STATUSES, WHOP_LEDGER_KINDS } from '@/lib/whop/whop-core';
import { METRICS_NULL_REASONS } from '@/lib/metrics/snapshot-failure';

interface SnapshotTable {
  constraints: Record<string, string>;
}

interface Snapshot {
  tables: Record<string, SnapshotTable>;
}

interface EnumCheck {
  table: string;
  column: string;
  values: string[];
}

const repoRoot = findRepoRoot(import.meta.url);
const snapshot = JSON.parse(readFileSync(join(repoRoot, 'supabase', 'schema.snapshot.json'), 'utf8')) as Snapshot;

function parseEnumChecks(): Map<string, EnumCheck> {
  const checks = new Map<string, EnumCheck>();
  for (const [table, definition] of Object.entries(snapshot.tables)) {
    for (const [name, text] of Object.entries(definition.constraints)) {
      if (!text.startsWith('CHECK')) continue;
      const list = /(\w+) = ANY \(ARRAY\[([^\]]*)\]\)/.exec(text);
      if (list !== null) {
        const values = [...list[2].matchAll(/'([^']*)'::text/g)].map((value) => value[1]);
        checks.set(name, { table, column: list[1], values });
        continue;
      }
      const contains = /(\w+) <@ ARRAY\[([^\]]*)\]/.exec(text);
      if (contains !== null) {
        const values = [...contains[2].matchAll(/'([^']*)'::text/g)].map((value) => value[1]);
        checks.set(name, { table, column: contains[1], values });
        continue;
      }
      const single = /(\w+) = '([^']*)'::text/.exec(text);
      if (single !== null) {
        checks.set(name, { table, column: single[1], values: [single[2]] });
      }
    }
  }
  return checks;
}

const EXPECTED: Record<string, readonly string[]> = {
  persona_memories_kind_check: PERSONA_MEMORY_KINDS,
  persona_bible_versions_author_check: PERSONA_BIBLE_AUTHORS,
  persona_bible_versions_origin_check: PERSONA_BIBLE_VERSION_ORIGINS,
  persona_bible_versions_origin_shape_check: ['proposal_owner', 'proposal_auto'],
  persona_bible_proposals_layer_check: PERSONA_BIBLE_LAYERS,
  persona_bible_proposals_status_check: PERSONA_BIBLE_PROPOSAL_STATUSES,
  persona_bible_proposals_decided_by_check: PERSONA_BIBLE_PROPOSAL_DECIDERS,
  persona_bible_proposals_decision_check: [PERSONA_BIBLE_PROPOSAL_STATUSES[0]],
  persona_bible_proposals_auto_check: [PERSONA_BIBLE_LAYERS[1]],
  post_captions_status_check: POST_CAPTION_STATUSES,
  post_captions_retry_check: POST_CAPTION_RETRY_STATUSES,
  post_captions_video_id_check: POST_CAPTION_NO_VIDEO_STATUSES,
  post_thumbnail_tags_source_check: THUMBNAIL_TAG_SOURCES,
  experiments_provider_check: [EXPERIMENT_PROVIDER],
  experiments_variable_check: EXPERIMENT_VARIABLES,
  experiments_metric_check: EXPERIMENT_METRICS,
  experiments_variable_metric_check: Object.entries(EXPERIMENT_METRIC_BY_VARIABLE).flatMap(([variable, metric]) => (metric === 'views_lift' ? [variable] : [])),
  experiments_status_check: EXPERIMENT_STATUSES,
  experiments_lifecycle_check: ['queued'],
  experiments_stopped_by_check: EXPERIMENT_STOPPERS,
  experiments_result_check: ['finished'],
  experiments_thumbnail_tag_check: THUMBNAIL_TAG_KEYS,
  experiment_assignments_arm_check: EXPERIMENT_ARMS,
  video_scripts_status_check: VIDEO_SCRIPT_STATUSES,
  social_accounts_provider_check: ACCOUNT_PROVIDERS,
  post_metrics_provider_check: SOCIAL_PROVIDERS,
  post_metrics_daily_provider_check: SOCIAL_PROVIDERS,
  schedules_publish_mode_check: ScheduleRowSchema.shape.publish_mode.options,
  post_metrics_metrics_window_check: [...HISTORY_METRICS_WINDOWS, ...METRICS_WINDOWS],
  post_metrics_done_metrics_window_check: [...HISTORY_METRICS_WINDOWS, ...METRICS_WINDOWS],
  post_metrics_analytics_status_check: ANALYTICS_STATUSES,
  publish_ledger_status_check: PUBLISH_LEDGER_STATUSES,
  video_uploads_status_check: VIDEO_UPLOAD_STATUSES,
  video_uploads_declared_content_type_check: UPLOAD_CONTENT_TYPES,
  video_uploads_detected_content_type_check: UPLOAD_CONTENT_TYPES,
  scheduled_posts_media_kind_check: SCHEDULED_MEDIA_KINDS,
  scheduled_posts_media_ref_check: ['text'],
  scheduled_posts_status_check: SCHEDULED_POST_STATUSES,
  scheduled_posts_schedule_mode_check: SCHEDULE_MODES,
  scheduled_posts_youtube_privacy_check: PRIVACY_STATUSES,
  user_tool_configs_search_tool_check: TOOL_CONFIG_SEARCH_TOOLS,
  user_tool_configs_stock_sources_check: TOOL_CONFIG_STOCK_SOURCES,
  user_prompts_visibility_check: PROMPT_VISIBILITIES,
  prompt_versions_source_check: PROMPT_VERSION_SOURCES,
  live_sessions_status_check: LIVE_SESSION_STATUSES,
  live_destinations_status_check: LIVE_DESTINATION_STATUSES,
  live_destinations_provider_check: LIVE_PROVIDERS,
  user_prompts_kind_check: ['script', 'video', 'image', 'general'],
  prompt_versions_kind_check: ['script', 'video', 'image', 'general'],
  whop_connections_status_check: WHOP_CONNECTION_STATUSES,
  whop_creation_intents_status_check: WHOP_CREATION_INTENT_STATUSES,
  whop_ledger_kind_check: WHOP_LEDGER_KINDS,
  post_metrics_latest_last_attempt_reason_check: METRICS_NULL_REASONS,
};

describe('database enum checks match the code', () => {
  const checks = parseEnumChecks();

  it('parses the known constraints (the parser is not vacuous)', () => {
    expect(checks.size).toBeGreaterThanOrEqual(Object.keys(EXPECTED).length);
    expect(checks.get('social_accounts_provider_check')?.values).toContain('threads');
  });

  it('registers every enum check the database has', () => {
    const unregistered = [...checks.keys()].filter((name) => !(name in EXPECTED));
    expect(unregistered, `add these to EXPECTED with the TS list they mirror: ${unregistered.join(', ')}`).toEqual([]);
  });

  it('finds every registered constraint in the snapshot', () => {
    const missing = Object.keys(EXPECTED).filter((name) => !checks.has(name));
    expect(missing, `no migration creates: ${missing.join(', ')}`).toEqual([]);
  });

  for (const [name, expected] of Object.entries(EXPECTED)) {
    it(`${name} accepts exactly what the code accepts`, () => {
      const check = checks.get(name);
      expect(check, `${name} is not in the schema snapshot`).toBeDefined();
      expect([...(check?.values ?? [])].sort()).toEqual([...expected].sort());
    });
  }
});

describe('upsert targets have their unique key', () => {
  it('social_accounts has the unique key the upsert targets', () => {
    expect(snapshot.tables.social_accounts.constraints['social_accounts_user_provider_account_key']).toBe(
      'UNIQUE (user_id, provider, provider_account_id)',
    );
  });
});
