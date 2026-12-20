import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { logger } from '@/lib/logger';
import {
  PERSONA_CONTEXT_DESCRIPTION_MAX_CHARS,
  PERSONA_CONTEXT_LIFT_BASELINE_POSTS,
  PERSONA_CONTEXT_METRIC_ROW_CAP,
  PERSONA_CONTEXT_TOTALS_WINDOW,
  PERSONA_CONTEXT_SPOKEN_TEXT_MAX_CHARS,
  type PersonaContextPost,
} from '@/lib/contracts/persona-memory';
import { truncateChars } from '@/lib/publisher/text';
import { resolvePublishLinks } from '@/lib/publish-links';
import { youtubeThumbnailUrl } from '@/lib/publish-embed';
import { resolveCustomThumbnailUrl } from '@/lib/post-detail-media';
import { loadPostThumbnailTags } from '@/lib/post-thumbnail-tags';
import { loadPostsSpokenText } from '@/lib/post-captions/spoken-text';
import {
  ContextMetricRowSchema,
  LIFT_METRICS_WINDOW,
  LIFT_PROVIDER,
  liftViewsByPost,
  totalsByPost,
  viewsLiftFor,
  type ContextMetricRow,
  type ContextPostTotals,
} from '@/lib/persona-context-metrics';

const ContextPostRowSchema = z.object({
  id: z.string().min(1),
  title: z.string().nullable(),
  description: z.string().nullable(),
  status: z.string().min(1),
  slot_at: z.string().nullable(),
  published_at: z.string().nullable(),
  publish_outcomes: z.unknown(),
  thumbnail_upload_id: z.string().nullable(),
});

type ContextPostRow = z.infer<typeof ContextPostRowSchema>;

const IdRowsSchema = z.array(z.object({ id: z.string().min(1) }));

function excerpt(text: string | null, max: number): string | null {
  if (text === null) return null;
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  return Array.from(trimmed).length <= max ? trimmed : `${truncateChars(trimmed, max - 1).trimEnd()}…`;
}

async function personaScheduleIds(supabase: SupabaseClient, userId: string, personaId: string): Promise<string[] | null> {
  const schedules = await supabase.from('schedules').select('id').eq('user_id', userId).eq('persona_id', personaId);
  const rows = IdRowsSchema.safeParse(schedules.data);
  if (schedules.error || !rows.success) {
    logger.error('[persona-context] schedule lookup failed', { personaId, code: schedules.error?.code });
    return null;
  }
  return rows.data.map((row) => row.id);
}

async function baselinePostIds(supabase: SupabaseClient, userId: string, scheduleIds: string[]): Promise<string[] | null> {
  const baseline = await supabase
    .from('scheduled_posts')
    .select('id')
    .eq('user_id', userId)
    .eq('status', 'published')
    .in('schedule_id', scheduleIds)
    .not('published_at', 'is', null)
    .order('published_at', { ascending: false })
    .limit(PERSONA_CONTEXT_LIFT_BASELINE_POSTS);
  const rows = IdRowsSchema.safeParse(baseline.data);
  if (baseline.error || !rows.success) {
    logger.error('[persona-context] baseline lookup failed', { code: baseline.error?.code });
    return null;
  }
  return rows.data.map((row) => row.id);
}

const METRIC_COLUMNS = 'post_id, provider, account_id, external_id, metrics_window, views, likes, comments, average_view_percentage, collected_at';

function parseMetricRows(result: { data: unknown; error: { code?: string; message: string } | null }, what: string): ContextMetricRow[] {
  if (result.error) throw new Error(`${what} read failed: ${result.error.message}`);
  const rows = z.array(ContextMetricRowSchema).safeParse(result.data);
  if (!rows.success) throw new Error(`${what} returned an unexpected shape: ${z.prettifyError(rows.error)}`);
  return rows.data;
}

async function readPostMetrics(supabase: SupabaseClient, userId: string, postIds: string[]): Promise<ContextMetricRow[]> {
  const result = await supabase
    .from('post_metrics')
    .select(METRIC_COLUMNS)
    .eq('user_id', userId)
    .eq('metrics_window', PERSONA_CONTEXT_TOTALS_WINDOW)
    .in('post_id', postIds)
    .order('collected_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(PERSONA_CONTEXT_METRIC_ROW_CAP + 1);
  const rows = parseMetricRows(result, 'post metrics');
  if (rows.length > PERSONA_CONTEXT_METRIC_ROW_CAP) {
    logger.warn('[persona-context] post metrics truncated', { cap: PERSONA_CONTEXT_METRIC_ROW_CAP, posts: postIds.length });
    return rows.slice(0, PERSONA_CONTEXT_METRIC_ROW_CAP);
  }
  return rows;
}

async function readLiftViews(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  postIds: string[],
): Promise<Map<string, ContextPostTotals> | null> {
  const result = await supabase
    .from('post_metrics')
    .select(METRIC_COLUMNS)
    .eq('user_id', userId)
    .eq('metrics_window', LIFT_METRICS_WINDOW)
    .eq('provider', LIFT_PROVIDER)
    .in('post_id', postIds)
    .order('collected_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(PERSONA_CONTEXT_METRIC_ROW_CAP + 1);
  const rows = parseMetricRows(result, 'lift metrics');
  if (rows.length > PERSONA_CONTEXT_METRIC_ROW_CAP) {
    logger.warn('[persona-context] lift metrics truncated, lift left empty', { personaId, cap: PERSONA_CONTEXT_METRIC_ROW_CAP });
    return null;
  }
  return liftViewsByPost(rows);
}

function thumbnailUrlFor(supabase: SupabaseClient, userId: string, row: ContextPostRow): Promise<string | null> {
  const published = row.status === 'published' ? youtubeThumbnailUrl(resolvePublishLinks(row.publish_outcomes)) : null;
  if (published !== null) return Promise.resolve(published);
  return resolveCustomThumbnailUrl(supabase, row.id, userId, row);
}

export async function recentPersonaPosts(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  limit: number,
  now: Date,
): Promise<PersonaContextPost[] | null> {
  const scheduleIds = await personaScheduleIds(supabase, userId, personaId);
  if (scheduleIds === null) return null;
  if (scheduleIds.length === 0) return [];
  const posts = await supabase
    .from('scheduled_posts')
    .select('id, title, description, status, slot_at, published_at, publish_outcomes, thumbnail_upload_id')
    .eq('user_id', userId)
    .in('schedule_id', scheduleIds)
    .order('slot_at', { ascending: false })
    .limit(limit);
  const parsed = z.array(ContextPostRowSchema).safeParse(posts.data);
  if (posts.error || !parsed.success) {
    logger.error('[persona-context] post lookup failed', { personaId, code: posts.error?.code });
    return null;
  }
  const rows = parsed.data;
  if (rows.length === 0) return [];
  const postIds = rows.map((row) => row.id);
  const baseline = await baselinePostIds(supabase, userId, scheduleIds);
  if (baseline === null) return null;
  try {
    const [metrics, liftViews, tags, spoken, thumbnails] = await Promise.all([
      readPostMetrics(supabase, userId, postIds),
      readLiftViews(supabase, userId, personaId, [...new Set([...postIds, ...baseline])]),
      loadPostThumbnailTags(supabase, postIds),
      loadPostsSpokenText(supabase, postIds, now),
      Promise.all(rows.map((row) => thumbnailUrlFor(supabase, userId, row))),
    ]);
    const totals = totalsByPost(metrics);
    return rows.map((row, index) => {
      const total = totals.get(row.id);
      const caption = spoken.get(row.id);
      return {
        id: row.id,
        title: row.title,
        status: row.status,
        slotAt: row.slot_at,
        publishedAt: row.published_at,
        views: total === undefined ? null : total.views,
        likes: total === undefined ? null : total.likes,
        comments: total === undefined ? null : total.comments,
        description: excerpt(row.description, PERSONA_CONTEXT_DESCRIPTION_MAX_CHARS),
        thumbnailUrl: thumbnails[index],
        thumbnailTags: tags.get(row.id)?.tags ?? null,
        spokenText: caption === undefined ? null : excerpt(caption.text, PERSONA_CONTEXT_SPOKEN_TEXT_MAX_CHARS),
        scriptMismatch: caption === undefined ? null : caption.scriptMismatch,
        averageViewPercentage: total === undefined ? null : total.averageViewPercentage,
        viewsLift: row.status === 'published' && liftViews !== null ? viewsLiftFor(row.id, baseline, liftViews) : null,
      };
    });
  } catch (error) {
    logger.error('[persona-context] post facts lookup failed', {
      personaId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
