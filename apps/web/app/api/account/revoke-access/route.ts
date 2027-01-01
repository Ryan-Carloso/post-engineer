import { NextResponse } from 'next/server';
import { revokeAllAccess } from '@/lib/account-access';
import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { logger } from '@/lib/logger';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireWebSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const ROUTE = 'POST /api/account/revoke-access';

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error } = await requireWebSession(request, { confirmSession: true });
  if (error || !auth) return error;
  const limited = await applyRateLimit(request, RATE_LIMITS.accountRevokeAccess, auth.userId);
  if (limited) return limited;
  try {
    const revoked = await revokeAllAccess(createSupabaseServiceClient(), auth.userId);
    return NextResponse.json({ success: true, ...revoked });
  } catch (revokeError) {
    logger.error('[api/account] revoke access failed', revokeError);
    return apiErrorResponse(500, 'Failed to end the access of API keys and apps.', { route: ROUTE, code: 'INTERNAL_ERROR' });
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
