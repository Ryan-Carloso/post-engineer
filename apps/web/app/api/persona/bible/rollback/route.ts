import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { validatePersonaId, personaValidationError } from '@/lib/persona-route-auth';
import { RollbackPersonaBibleBodySchema } from '@/lib/contracts/persona-bible';
import { readJsonObject } from '@/lib/persona-memory-body';
import { loadPersonaBibleVersion, savePersonaBibleVersion } from '@/lib/persona-bible-versions-store';

const ROUTE = 'POST /api/persona/bible/rollback';

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaWrite, auth.userId);
  if (limited) return limited;
  if (auth.isApiKey === true) {
    return apiErrorResponse(403, 'Only the owner can roll back a persona bible, on the site, not through an API key.', {
      route: ROUTE,
      code: ERROR_CODES.BROWSER_SESSION_REQUIRED,
    });
  }
  if (auth.isOAuth === true) {
    return apiErrorResponse(403, 'Only the owner can roll back a persona bible, on the site, not through an OAuth app.', {
      route: ROUTE,
      code: ERROR_CODES.BROWSER_SESSION_REQUIRED,
    });
  }

  const fields = await readJsonObject(request, ROUTE);
  if (fields instanceof NextResponse) return fields;
  const body = RollbackPersonaBibleBodySchema.safeParse(fields);
  if (!body.success) {
    const issue = body.error.issues[0];
    const field = typeof issue?.path[0] === 'string' ? issue.path[0] : 'body';
    return personaValidationError(ROUTE, `${field}: ${issue?.message ?? 'invalid'}`, field);
  }
  const personaId = validatePersonaId(body.data.personaId, ROUTE);
  if (personaId instanceof NextResponse) return personaId;

  const target = await loadPersonaBibleVersion(auth.userId, personaId, body.data.version, ROUTE);
  if (target instanceof NextResponse) return target;
  const saved = await savePersonaBibleVersion(
    { personaId, userId: auth.userId, bible: target.bible, author: 'owner', reason: null, restoredFrom: target.version, origin: 'rollback', proposalId: null },
    ROUTE,
  );
  if (saved instanceof NextResponse) return saved;
  if (saved.version === null || saved.bibleUpdatedAt === null) {
    return apiErrorResponse(500, 'The rollback saved no version.', { route: ROUTE, code: ERROR_CODES.INTERNAL_ERROR });
  }
  return NextResponse.json({
    success: true,
    bible: target.bible,
    bibleUpdatedAt: saved.bibleUpdatedAt,
    version: saved.version,
    restoredFrom: target.version,
  });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
