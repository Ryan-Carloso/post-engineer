import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { parsePersonaPublishingAccountsQuery } from '@/lib/contracts/accounts';
import { getPersonaCoverage } from '@/lib/persona-coverage';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';

const ROUTE = 'GET /api/persona/coverage';
const PostAtSchema = z.iso.datetime({ offset: true }).nullable();

async function getHandler(request: Request): Promise<NextResponse> {
  const session = await requireSupabaseSession(request);
  if (session.error || !session.auth) {
    return session.error ?? apiErrorResponse(401, 'Unauthorized.', { route: ROUTE });
  }
  const auth = session.auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaCoverage, auth.userId);
  if (limited) return limited;
  const params = new URL(request.url).searchParams;
  const parsed = parsePersonaPublishingAccountsQuery(params);
  if (!parsed.ok) {
    return apiErrorResponse(400, parsed.error, {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'personaId',
    });
  }
  const postAt = PostAtSchema.safeParse(params.get('at'));
  if (!postAt.success) {
    return apiErrorResponse(400, 'at must be an ISO date with a time zone.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'at',
    });
  }
  const supabase: SupabaseClient =
    auth.isApiKey === true || auth.isOAuth === true
      ? createSupabaseServiceClient()
      : await createSupabaseServerClient();
  try {
    const coverage = await getPersonaCoverage(
      supabase,
      auth.userId,
      parsed.personaId,
      new Date(),
      postAt.data === null ? null : new Date(postAt.data),
    );
    return NextResponse.json({ success: true, ...coverage });
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
        ? error.code
        : null;
    if (code === 'PERSONA_NOT_FOUND') {
      return apiErrorResponse(404, 'Persona not found.', {
        route: ROUTE,
        code: ERROR_CODES.PERSONA_NOT_FOUND,
        field: 'personaId',
      });
    }
    logger.warn('[api/persona/coverage] lookup failed', { route: ROUTE, error: error instanceof Error ? error.message : String(error) });
    return apiErrorResponse(500, formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
