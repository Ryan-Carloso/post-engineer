import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { AuthError } from '@/lib/errors';
import { getAuthenticatedClient } from '@/lib/upload/handlers';
import { getYouTubeVideoInfo } from '@/lib/youtube';
import { AnalyticsAuthError, analyticsDate, queryRetentionCurve, videoSnippet } from '@/lib/youtube-analytics';
import { isProvisional, parseRetentionCurveQuery } from '@/lib/metrics/metrics-query';
import { findRetentionDrop, videoDurationSeconds } from '@/lib/metrics/retention-drop';
import {
  retentionKey,
  storeCurve,
  storedCurve,
  storedVideoFacts,
  storeVideoFacts,
  type RetentionVideoFacts,
  type StoredRetentionCurve,
} from '@/lib/metrics/retention-cache';
import { rateLimitedResponse } from '@/lib/rate-limit-response';
import type { RateLimitDecision } from '@/lib/rate-limit-shared';
import { YOUTUBE_USER_DAILY_LIMITS, takeYouTubeUserCall } from '@/lib/youtube-user-limits';

const ROUTE = 'GET /api/metrics/retention-curve';

function curveResponse(curve: StoredRetentionCurve, video: RetentionVideoFacts, now: Date): NextResponse {
  return NextResponse.json({
    success: true,
    points: curve.points,
    drop: findRetentionDrop(curve.points, video.durationSeconds),
    startDate: curve.startDate,
    endDate: curve.endDate,
    provisional: isProvisional(curve.endDate, now.toISOString()),
  });
}

function dailyLimitResponse(daily: RateLimitDecision): NextResponse {
  const limit = YOUTUBE_USER_DAILY_LIMITS.read;
  return rateLimitedResponse(
    daily,
    limit,
    `You reached the daily limit of ${limit} YouTube readings. It starts again at midnight Pacific time.`,
  );
}

async function loadVideoFacts(
  client: Awaited<ReturnType<typeof getAuthenticatedClient>>,
  accountId: string,
  videoId: string,
): Promise<RetentionVideoFacts | null> {
  const videoInfo = await getYouTubeVideoInfo(client, videoId);
  const snippet = videoSnippet(videoInfo);
  if (snippet.channelId !== accountId) {
    logger.warn('[api/metrics/retention-curve] video is not on the account channel', { account_id: accountId });
    return null;
  }
  const publishedAt = typeof snippet.publishedAt === 'string' ? new Date(snippet.publishedAt) : null;
  if (publishedAt === null || Number.isNaN(publishedAt.getTime())) return null;
  return { publishedAt, durationSeconds: videoDurationSeconds(videoInfo) };
}

async function loadCurve(userId: string, account: string, video: string): Promise<NextResponse> {
  const now = new Date();
  const key = retentionKey(userId, account, video);
  const facts = storedVideoFacts(key, now);
  const curve = storedCurve(key, now);
  if (facts !== null && curve !== null) return curveResponse(curve, facts, now);

  const daily = await takeYouTubeUserCall('read', userId, now);
  if (!daily.allowed) return dailyLimitResponse(daily);
  const client = await getAuthenticatedClient(userId, account);
  const loaded = facts ?? (await loadVideoFacts(client, account, video));
  if (loaded === null) return apiErrorResponse(404, 'Video not found.', { route: ROUTE });
  if (facts === null) storeVideoFacts(key, loaded, now);
  const range = { videoId: video, startDate: analyticsDate(loaded.publishedAt), endDate: analyticsDate(now) };
  const result = await queryRetentionCurve(client, range);
  if (result.kind === 'scope_missing') {
    return apiErrorResponse(403, 'Reconnect YouTube to enable retention stats.', {
      route: ROUTE,
      code: 'YOUTUBE_ANALYTICS_SCOPE_MISSING',
    });
  }
  const fresh = { points: result.points, startDate: range.startDate, endDate: range.endDate };
  storeCurve(key, fresh, now);
  return curveResponse(fresh, loaded, now);
}

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.retentionCurve, auth.userId);
  if (limited) return limited;

  const parsed = parseRetentionCurveQuery(new URL(request.url).searchParams);
  if ('error' in parsed) {
    return apiErrorResponse(400, parsed.error, {
      route: ROUTE,
      field: parsed.field,
      logMessage: 'Invalid retention curve query.',
      metadata: { detail: parsed.error.slice(0, 200) },
    });
  }

  const lookup = createSupabaseServiceClient()
    .from('post_metrics')
    .select('post_id')
    .eq('user_id', auth.userId)
    .eq('provider', 'youtube')
    .eq('account_id', parsed.account)
    .eq('external_id', parsed.video);
  const { data, error } = await lookup.order('collected_at', { ascending: false }).limit(1);
  if (error) {
    logger.error('[api/metrics/retention-curve] ownership lookup failed', error);
    return apiErrorResponse(500, 'Failed to load the video.', { route: ROUTE, cause: error });
  }
  if (!Array.isArray(data) || data.length === 0) {
    return apiErrorResponse(404, 'Video not found.', { route: ROUTE });
  }

  try {
    return await loadCurve(auth.userId, parsed.account, parsed.video);
  } catch (caught) {
    if (caught instanceof AuthError) {
      return apiErrorResponse(403, 'Reconnect YouTube to enable retention stats.', {
        route: ROUTE,
        code: 'YOUTUBE_RECONNECT_REQUIRED',
      });
    }
    if (caught instanceof Error && caught.message === 'Video not found') {
      return apiErrorResponse(404, 'Video not found.', { route: ROUTE });
    }
    return apiErrorResponse(502, 'YouTube Analytics is unavailable. Try again later.', {
      route: ROUTE,
      code: caught instanceof AnalyticsAuthError ? 'YOUTUBE_ANALYTICS_REJECTED' : 'YOUTUBE_ANALYTICS_UNAVAILABLE',
      cause: caught,
    });
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
