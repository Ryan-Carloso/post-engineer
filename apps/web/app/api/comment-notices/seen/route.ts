import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireWebSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { readRequestJson } from '@/lib/request-body';

const ROUTE = 'POST /api/comment-notices/seen';

const SeenBodySchema = z.object({ noticeId: z.string().uuid() }).strict();

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireWebSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.commentNoticeSeen, auth.userId);
  if (limited) return limited;
  const read = await readRequestJson(request, ROUTE);
  if (!read.ok) return read.response;
  const rawBody = read.value;
  const parsed = SeenBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return apiErrorResponse(400, 'A comment notice id is required.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'noticeId',
    });
  }
  const { data, error } = await createSupabaseServiceClient()
    .from('post_comment_notices')
    .update({ seen_at: new Date().toISOString(), new_count: 0 })
    .eq('id', parsed.data.noticeId)
    .eq('user_id', auth.userId)
    .select('id');
  if (error) {
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: error,
    });
  }
  if (data.length === 0) return apiErrorResponse(404, 'Comment notice not found.', { route: ROUTE });
  return NextResponse.json({ success: true });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
