import type { SupabaseClient } from '@supabase/supabase-js';
import { commentWarningsFromOutcomes, type FirstCommentOutcomeWarning } from './first-comment/outcome-warnings';
import { resolvePublishLinks, type PublishLink } from './publish-links';
import { buildScheduleDetail, type ScheduleDetailRow } from './post-detail-schedule';
import { noticesFromOutcomes, retryScheduleFromOutcomes, type PublishProviderFailure, type PublishUserNotice } from './publish-user-notice';
import { isPersonaAllowed, isScopedApiKey, type PersonaScopeContext } from './api-keys';
import { logger } from './logger';
import { postUrlFor } from './post-url';
import { scrubSecretValues } from './scrub-error-text';
import { readPostPromptFacts } from './prompt-versions';
import { buildLegacyPromptRef } from '@/lib/contracts/prompt-ref';
import type { PostDailyMetric, PostMetricsWindow, PostPromptFacts, PostScriptFacts, SlotMedia } from './slot-detail';
import { createSupabaseServiceClient } from './supabase/service';
import { resolveCustomThumbnailUrl, resolveSlotMedia } from './post-detail-media';
import { readLivePostMetrics, readPostMetrics, type LivePostMetrics } from './post-detail-metrics';
import type { LiveCountView } from './metrics/metrics-query';
import { slotRetryState, type SlotRetryState } from './publisher/media-retention';
import { readNativeAccounts } from './post-detail-native';
import { nativeYouTubePublishAt, slotDispatchState } from './post-detail-dispatch';
import type { NativeAccountSummary } from './native/accounts';
import type { PostThumbnailTags } from './contracts/thumbnail-tags';
import { loadPostThumbnailTags } from './post-thumbnail-tags';

export function personaScopeOf(auth: PersonaScopeContext): readonly string[] | null {
  return isScopedApiKey(auth) ? (auth.personaIds ?? []) : null;
}

function inPersonaScope(scope: readonly string[] | null, personaId: string | null): boolean {
  if (scope === null || personaId === null) return true;
  return isPersonaAllowed(scope, personaId);
}

export interface SlotPostDetail {
  slot: {
    id: string;
    scheduleId: string;
    slotAt: string;
    status: string;
    title: string | null;
    description: string | null;
    error: string | null;
    publishedAt: string | null;
    publishLinks: PublishLink[];
    userNotices: PublishUserNotice[];
    providerFailures: PublishProviderFailure[];
    firstComment: string | null;
    commentWarnings: FirstCommentOutcomeWarning[];
    postUrl: string | null;
    media: SlotMedia | null;
    customThumbnailUrl: string | null;
    thumbnailTags: PostThumbnailTags | null;
    retry: SlotRetryState;
    nextRetryAt: string | null;
    retryNotice: string | null;
    dispatch?: { scheduled: boolean };
  };
  schedule: ReturnType<typeof buildScheduleDetail>;
  persona: { id: string; name: string } | null;
  prompt: PostPromptFacts | null;
  script: PostScriptFacts | null;
  metrics: PostMetricsWindow[];
  dailyMetrics: PostDailyMetric[];
  live: LiveCountView[];
  nativeAccounts: NativeAccountSummary[];
}

function isNotFound(error: unknown): boolean {
  return (error as { code?: string }).code === 'PGRST116';
}

async function readPersona(
  supabase: SupabaseClient,
  personaId: string,
): Promise<{ id: string; name: string } | null> {
  const { data: persona, error: personaError } = await supabase
    .from('personas')
    .select('id, name')
    .eq('id', personaId)
    .single();
  if (personaError && !isNotFound(personaError)) {
    logger.warn('[post-detail] persona lookup failed', {
      code: personaError.code,
      message: personaError.message,
    });
  }
  return persona as { id: string; name: string } | null;
}

async function readScript(
  supabase: SupabaseClient,
  row: { id: string; script_id: string | null },
  userId: string,
  personaScope: readonly string[] | null,
): Promise<PostScriptFacts | null> {
  if (typeof row.script_id !== 'string' || row.script_id.length === 0) return null;
  const { data: scriptRow, error: scriptError } = await supabase
    .from('video_scripts')
    .select('id, title, hook, status, persona_id, user_id')
    .eq('id', row.script_id)
    .maybeSingle();
  if (scriptError) {
    logger.warn('[post-detail] script lookup failed', { slotId: row.id, message: scriptError.message });
    return null;
  }
  if (scriptRow === null) return null;
  const candidate = scriptRow as { id: string; title: string; hook: string; status: string; persona_id: string; user_id: string };
  const inScope = candidate.user_id === userId && inPersonaScope(personaScope, candidate.persona_id);
  return inScope
    ? { id: candidate.id, title: candidate.title, hook: candidate.hook, status: candidate.status }
    : null;
}

function readSlotLiveMetrics(
  userId: string,
  row: { id: string; status: string; published_at: string | null; publish_outcomes: unknown },
  personaId: string | null,
): Promise<LivePostMetrics> {
  if (row.status !== 'published' || row.published_at === null) return Promise.resolve({ live: [], dailyMetrics: [] });
  return readLivePostMetrics(userId, {
    id: row.id,
    personaId,
    publishedAt: row.published_at,
    outcomes: Array.isArray(row.publish_outcomes) ? row.publish_outcomes : [],
  });
}

async function readThumbnailTags(supabase: SupabaseClient, slotId: string): Promise<PostThumbnailTags | null> {
  try {
    const tags = await loadPostThumbnailTags(supabase, [slotId]);
    return tags.get(slotId) ?? null;
  } catch (error) {
    logger.warn('[post-detail] thumbnail tags lookup failed', {
      slotId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

function slotPromptRef(row: { prompt_ref?: unknown; prompt_version_id?: unknown }): string | null {
  if (typeof row.prompt_ref === 'string') return row.prompt_ref;
  return typeof row.prompt_version_id === 'string' ? buildLegacyPromptRef(row.prompt_version_id) : null;
}

function retryScheduleForRow(row: { status: string; publish_outcomes: unknown; publish_not_before: string | null }, now: Date) {
  return retryScheduleFromOutcomes(row.publish_outcomes, now, row.status === 'publishing' ? row.publish_not_before : undefined);
}

export async function getSlotPost(
  supabase: SupabaseClient,
  slotId: string,
  userId: string,
  personaScope: readonly string[] | null,
): Promise<SlotPostDetail | null> {
  const { data: slot, error: slotError } = await supabase
    .from('scheduled_posts')
    .select('id, schedule_id, slot_at, status, title, description, error, published_at, publish_outcomes, publish_not_before, prompt_version_id, prompt_ref, media_kind, media_ref, media_content_type, first_comment, media_expires_at, thumbnail_upload_id, script_id, dispatch_at, dispatch_set_at')
    .eq('id', slotId)
    .eq('user_id', userId)
    .single();
  if (slotError) {
    if (isNotFound(slotError)) return null;
    throw slotError;
  }
  const row = slot as {
    id: string;
    schedule_id: string;
    slot_at: string;
    status: string;
    title: string | null;
    description: string | null;
    error: string | null;
    published_at: string | null;
    publish_outcomes: unknown;
    publish_not_before: string | null;
    prompt_version_id: string | null;
    prompt_ref: string | null;
    media_kind: string | null;
    media_ref: string | null;
    media_content_type: string | null;
    media_expires_at: string | null;
    first_comment: string | null;
    thumbnail_upload_id: string | null;
    script_id: string | null;
    dispatch_at: string | null;
    dispatch_set_at: string | null;
  };

  const { data: schedule, error: scheduleError } = await supabase
    .from('schedules')
    .select('id, persona_id, providers, youtube_account_ids, instagram_account_ids, linkedin_account_ids, bluesky_account_ids, threads_account_ids, facebook_account_ids, pinterest_account_ids, pinterest_board_id, threespeak_account_ids, rumble_account_ids, fanvue_account_ids, telegram_account_ids, tumblr_account_ids, ghost_account_ids, wordpress_account_ids, blogger_account_ids, mastodon_account_ids, devto_account_ids, hashnode_account_ids, timezone, publish_mode')
    .eq('id', row.schedule_id)
    .eq('user_id', userId)
    .maybeSingle();
  if (scheduleError) throw scheduleError;
  const scheduleRow = schedule as ScheduleDetailRow | null;
  if (!scheduleRow) return null;
  if (!inPersonaScope(personaScope, scheduleRow.persona_id)) return null;

  const promptRef = slotPromptRef(row);
  let thumbnailPromise: Promise<string | null> = Promise.resolve(null);
  if ((scheduleRow.providers ?? []).includes('youtube')) {
    const thumbnailClient = row.thumbnail_upload_id === null || row.thumbnail_upload_id === undefined
      ? supabase
      : createSupabaseServiceClient();
    thumbnailPromise = resolveCustomThumbnailUrl(thumbnailClient, row.id, userId, row);
  }
  const [personaRow, prompt, script, metrics, liveMetrics, customThumbnailUrl, media, nativeAccounts, thumbnailTags] = await Promise.all([
    scheduleRow.persona_id === null
      ? Promise.resolve(null)
      : readPersona(supabase, scheduleRow.persona_id),
    promptRef === null
      ? Promise.resolve(null)
      : readPostPromptFacts({ legacyOnly: () => createSupabaseServiceClient() }, promptRef),
    readScript(supabase, row, userId, personaScope),
    row.status === 'published'
      ? readPostMetrics(supabase, row.id, userId, personaScope, scheduleRow.persona_id, row.published_at)
      : Promise.resolve<PostMetricsWindow[]>([]),
    readSlotLiveMetrics(userId, row, scheduleRow.persona_id),
    thumbnailPromise,
    row.media_kind === 'upload' || row.media_kind === 'image' || row.media_kind === 'text'
      ? resolveSlotMedia(createSupabaseServiceClient(), row.id, userId, row)
      : Promise.resolve(null),
    readNativeAccounts(supabase, userId, row.publish_outcomes),
    readThumbnailTags(supabase, row.id),
  ]);
  const now = new Date();
  const publishNotices = noticesFromOutcomes(row.publish_outcomes, now);
  const retrySchedule = retryScheduleForRow(row, now);

  return {
    slot: {
      id: row.id,
      scheduleId: row.schedule_id,
      slotAt: row.slot_at,
      status: row.status,
      title: row.title,
      description: row.description,
      error: row.error === null ? null : scrubSecretValues(row.error),
      publishedAt: row.published_at,
      postUrl: postUrlFor(row.id),
      media,
      customThumbnailUrl,
      thumbnailTags,
      publishLinks: row.status === 'published' ? resolvePublishLinks(row.publish_outcomes) : [],
      userNotices: publishNotices.userNotices,
      providerFailures: publishNotices.providerFailures,
      firstComment: row.first_comment ?? null,
      commentWarnings: commentWarningsFromOutcomes(row.publish_outcomes),
      retry: slotRetryState(row.status, row.publish_outcomes, row.media_expires_at, now, row.publish_not_before),
      nextRetryAt: retrySchedule.nextRetryAt,
      retryNotice: retrySchedule.retryNotice,
      dispatch: slotDispatchState({
        status: row.status,
        dispatchSetAt: row.dispatch_set_at,
        dispatchAt: row.dispatch_at,
        nativeYouTubeAt: nativeYouTubePublishAt(row.publish_outcomes),
      }),
    },
    schedule: buildScheduleDetail(scheduleRow),
    persona: personaRow,
    prompt,
    script,
    metrics,
    dailyMetrics: liveMetrics.dailyMetrics,
    live: liveMetrics.live,
    nativeAccounts,
  };
}
