import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { routeErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { readRequestJson } from '@/lib/request-body';

const ROUTE = 'POST /api/auth/reset-password';

const ResetBodySchema = z.object({ email: z.string().trim().email().max(320) }).strict();

async function postHandler(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.passwordReset);
  if (limited) return limited;

  const read = await readRequestJson(request, ROUTE);
  if (!read.ok) return read.response;
  const rawBody = read.value;
  const parsed = ResetBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return routeErrorResponse(400, 'A valid email is required.', ROUTE, {
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'email',
    });
  }

  const origin = new URL(request.url).origin;
  const redirectTo = `${origin}/auth/callback?next=${encodeURIComponent('/reset-password')}`;
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, { redirectTo });
  if (error) {
    return routeErrorResponse(500, 'Could not send the reset email.', ROUTE, {
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: error,
    });
  }

  return NextResponse.json({ success: true });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
