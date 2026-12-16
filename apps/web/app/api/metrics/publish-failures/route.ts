import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { isScopedApiKey } from '@/lib/api-keys';
import { apiErrorResponse } from '@/lib/api-error';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { UUID, parsePublishFailuresQuery } from '@/lib/metrics/metrics-query';
import { fetchPublishFailures } from '@/lib/metrics/publish-failures';

const ROUTE = 'GET /api/metrics/publish-failures';

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.metrics, auth.userId);
  if (limited) return limited;

  const parsed = parsePublishFailuresQuery(new URL(request.url).searchParams);
  if (!parsed.ok) {
    return apiErrorResponse(400, parsed.error, {
      route: ROUTE,
      field: parsed.field,
      logMessage: 'Invalid publish-failures query.',
      metadata: { detail: parsed.error.slice(0, 200) },
    });
  }

  try {
    let personaIds: string[] | null = null;
    if (isScopedApiKey(auth)) {
      personaIds = auth.personaIds === undefined ? [] : auth.personaIds.filter((id) => UUID.test(id));
    }
    const result = await fetchPublishFailures(
      createSupabaseServiceClient(),
      auth.userId,
      parsed.query,
      new Date(),
      { personaIds },
    );
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    logger.error('[api/metrics/publish-failures] query failed', error);
    return apiErrorResponse(500, 'Failed to load metrics.', { route: ROUTE, cause: error });
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
