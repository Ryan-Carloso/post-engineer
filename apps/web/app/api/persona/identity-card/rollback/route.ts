import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { checkPersonaScope, personaValidationError } from '@/lib/persona-route-auth';
import { RollbackPersonaIdentityCardBodySchema } from '@/lib/contracts/persona-identity-card';
import { readJsonObject } from '@/lib/persona-request-body';
import { IdentityCardHistoryError, rollbackIdentityCard } from '@/lib/persona-identity-card-history';

const ROUTE = 'POST /api/persona/identity-card/rollback';

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error } = await requireSupabaseSession(request);
  if (error) return error;
  if (auth.isApiKey === true || auth.isOAuth === true) {
    return apiErrorResponse(403, 'Only the owner can roll back an identity card.', { route: ROUTE, code: ERROR_CODES.BROWSER_SESSION_REQUIRED });
  }
  const limited = await applyRateLimit(request, RATE_LIMITS.personaWrite, auth.userId);
  if (limited) return limited;
  const raw = await readJsonObject(request, ROUTE);
  if (raw instanceof NextResponse) return raw;
  const body = RollbackPersonaIdentityCardBodySchema.safeParse(raw);
  if (!body.success) {
    const issue = body.error.issues[0];
    return personaValidationError(ROUTE, `${issue?.path.join('.') ?? 'body'}: ${issue?.message ?? 'invalid'}`, 'body');
  }
  const personaId = checkPersonaScope(auth.personaIds, body.data.personaId, ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  try {
    const result = await rollbackIdentityCard(createSupabaseServiceClient(), {
      userId: auth.userId,
      personaId,
      version: body.data.version,
    });
    return NextResponse.json({ success: true, identityCard: result.card, version: result.version, restoredFrom: result.restoredFrom });
  } catch (failure) {
    if (failure instanceof IdentityCardHistoryError) {
      if (failure.code === 'not_found') {
        return apiErrorResponse(404, 'This persona has no identity card version with that number.', {
          route: ROUTE,
          code: ERROR_CODES.VALIDATION_FAILED,
          field: 'version',
        });
      }
      if (failure.code === 'invalid') return personaValidationError(ROUTE, failure.message, 'version');
    }
    return apiErrorResponse(500, 'Failed to roll back the identity card.', { route: ROUTE, code: ERROR_CODES.INTERNAL_ERROR });
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
