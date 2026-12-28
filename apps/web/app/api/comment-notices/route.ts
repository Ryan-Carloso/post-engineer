import { NextResponse } from 'next/server';
import { requireWebSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { listCommentNotices, refreshCommentNotices } from '@/lib/comment-notices/store';

const ROUTE = 'GET /api/comment-notices';

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireWebSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.commentNotices, auth.userId);
  if (limited) return limited;
  const supabase = createSupabaseServiceClient();
  await refreshCommentNotices(supabase, auth.userId);
  try {
    return NextResponse.json({ success: true, notices: await listCommentNotices(supabase, auth.userId) });
  } catch (error) {
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: error,
    });
  }
}

export const maxDuration = 60;

export const GET = withApiErrorReporting(ROUTE, getHandler, { reportSuccess: false, getUserId: resolveReportingUserId });
