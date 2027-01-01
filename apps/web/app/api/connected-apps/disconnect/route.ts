import { NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { logger } from '@/lib/logger';
import { disconnectApp } from '@/lib/oauth/connected-apps';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireWebSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { readRequestJson } from '@/lib/request-body';

const ROUTE = 'POST /api/connected-apps/disconnect';

const disconnectBodySchema = z.object({ clientId: z.string().min(1).max(2048) }).strict();

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error } = await requireWebSession(request);
  if (error || !auth) return error;
  const limited = await applyRateLimit(request, RATE_LIMITS.connectedAppsDisconnect, auth.userId);
  if (limited) return limited;
  const read = await readRequestJson(request, ROUTE);
  if (!read.ok) return read.response;
  const body = disconnectBodySchema.safeParse(read.value);
  if (!body.success) {
    return apiErrorResponse(400, 'clientId is required.', { route: ROUTE, field: 'clientId' });
  }
  try {
    const disconnected = await disconnectApp(createSupabaseServiceClient(), auth.userId, body.data.clientId);
    return NextResponse.json({ success: true, disconnected });
  } catch (disconnectError) {
    logger.error('[api/connected-apps] disconnect failed', disconnectError);
    return apiErrorResponse(500, 'Failed to disconnect the app.', { route: ROUTE, code: 'INTERNAL_ERROR' });
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
