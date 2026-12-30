import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { logger } from '@/lib/logger';
import { listConnectedApps } from '@/lib/oauth/connected-apps';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireWebSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const ROUTE = 'GET /api/connected-apps';

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error } = await requireWebSession(request);
  if (error || !auth) return error;
  const limited = await applyRateLimit(request, RATE_LIMITS.connectedAppsList, auth.userId);
  if (limited) return limited;
  try {
    const apps = await listConnectedApps(createSupabaseServiceClient(), auth.userId);
    return NextResponse.json({ success: true, apps });
  } catch (listError) {
    logger.error('[api/connected-apps] list failed', listError);
    return apiErrorResponse(500, 'Failed to list connected apps.', { route: ROUTE, code: 'INTERNAL_ERROR' });
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
