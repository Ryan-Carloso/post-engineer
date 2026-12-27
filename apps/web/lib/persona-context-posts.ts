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
import { mapIdBatches, readAllIds } from '@/lib/supabase/id-batches';
import {
  CONTEXT_METRIC_COLUMNS,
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

const BaselineRowsSchema = z.array(z.object({ id: z.string().min(1), published_at: z.string() }));

function excerpt(text: string | null, max: number): string | null {
  if (text === null) return null;
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  return Array.from(trimmed).length <= max ? trimmed : `${truncateChars(trimmed, max - 1).trimEnd()}…`;
}

async function personaScheduleIds(supabase: SupabaseClient, userId: string, personaId: string): Promise<string[] | null> {
  try {
    return await readAllIds(() =>
      supabase.from('schedules').select('id', { count: 'exact' }).eq('user_id', userId).eq('persona_id', personaId),
    );
  } catch (error) {
    logger.error('[persona-context] schedule lookup failed', { persona_id: personaId, error: errorText(error) });
    return null;
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function newestFirst(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a > b ? -1 : 1;
}

async function newestAcrossBatches<Column extends string, Row extends Record<Column, string | null>>(
  scheduleIds: string[],
  limit: number,
  timeColumn: Column,
  read: (batch: string[]) => Promise<Row[]>,
): Promise<Row[]> {
  const pages = await mapIdBatches(scheduleIds, read);
  const rows = pages.flat();
  if (pages.length > 1) rows.sort((a, b) => newestFirst(a[timeColumn], b[timeColumn]));
  return rows.slice(0, limit);
}

async function baselinePostIds(supabase: SupabaseClient, userId: string, scheduleIds: string[]): Promise<string[] | null> {
  try {
    const rows = await newestAcrossBatches(scheduleIds, PERSONA_CONTEXT_LIFT_BASELINE_POSTS, 'published_at', async (batch) => {
      const { data, error } = await supabase
        .from('scheduled_posts')
        .select('id, published_at')
        .eq('user_id', userId)
        .eq('status', 'published')
        .in('schedule_id', batch)
        .not('published_at', 'is', null)
        .order('published_at', { ascending: false })
        .limit(PERSONA_CONTEXT_LIFT_BASELINE_POSTS);
      if (error) throw new Error(error.message);
      return BaselineRowsSchema.parse(data);
    });
    return rows.map((row) => row.id);
  } catch (error) {
    logger.error('[persona-context] baseline lookup failed', { error: errorText(error) });
    return null;
  }
}

async function newestPosts(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  scheduleIds: string[],
  limit: number,
): Promise<ContextPostRow[] | null> {
  try {
    return await newestAcrossBatches(scheduleIds, limit, 'slot_at', async (batch) => {
      const { data, error } = await supabase
        .from('scheduled_posts')
        .select('id, title, description, status, slot_at, published_at, publish_outcomes, thumbnail_upload_id')
        .eq('user_id', userId)
        .in('schedule_id', batch)
        .order('slot_at', { ascending: false })
        .limit(limit);
      if (error) throw new Error(error.message);
      return z.array(ContextPostRowSchema).parse(data);
    });
  } catch (error) {
    logger.error('[persona-context] post lookup failed', { persona_id: personaId, error: errorText(error) });
    return null;
  }
}

function parseMetricRows(result: { data: unknown; error: { code?: string; message: string } | null }, what: string): ContextMetricRow[] {
  if (result.error) throw new Error(`${what} read failed: ${result.error.message}`);
  const rows = z.array(ContextMetricRowSchema).safeParse(result.data);
  if (!rows.success) throw new Error(`${what} returned an unexpected shape: ${z.prettifyError(rows.error)}`);
  return rows.data;
}

async function readPostMetrics(supabase: SupabaseClient, userId: string, postIds: string[]): Promise<ContextMetricRow[]> {
  const result = await supabase
    .from('post_metrics')
    .select(CONTEXT_METRIC_COLUMNS)
    .eq('user_id', userId)
    .eq('metrics_window', PERSONA_CONTEXT_TOTALS_WINDOW)
    .in('post_id', postIds)
    .order('collected_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(PERSONA_CONTEXT_METRIC_ROW_CAP + 1);
  const rows = parseMetricRows(result, 'post metrics');
  if (rows.length > PERSONA_CONTEXT_METRIC_ROW_CAP) {
    logger.warn('[persona-context] post metrics truncated, totals left empty', { cap: PERSONA_CONTEXT_METRIC_ROW_CAP, posts: postIds.length });
    return [];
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
    .select(CONTEXT_METRIC_COLUMNS)
    .eq('user_id', userId)
    .eq('metrics_window', LIFT_METRICS_WINDOW)
    .eq('provider', LIFT_PROVIDER)
    .in('post_id', postIds)
    .order('collected_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(PERSONA_CONTEXT_METRIC_ROW_CAP + 1);
  const rows = parseMetricRows(result, 'lift metrics');
  if (rows.length > PERSONA_CONTEXT_METRIC_ROW_CAP) {
    logger.warn('[persona-context] lift metrics truncated, lift left empty', { persona_id: personaId, cap: PERSONA_CONTEXT_METRIC_ROW_CAP });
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
  const rows = await newestPosts(supabase, userId, personaId, scheduleIds, limit);
  if (rows === null) return null;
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
      persona_id: personaId,
      error: errorText(error),
    });
    return null;
  }
}
