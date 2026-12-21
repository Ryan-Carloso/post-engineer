import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { checkPersonaScope, personaValidationError } from '@/lib/persona-route-auth';
import { RollbackPersonaPersonalityBodySchema } from '@/lib/contracts/persona-personality';
import { readJsonObject } from '@/lib/persona-request-body';
import { loadPersonaPersonalityVersion, savePersonaPersonality } from '@/lib/persona-personality-store';
import { personalityStoreFailure } from '@/lib/persona-personality-route';

const ROUTE = 'POST /api/persona/personality/rollback';

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaWrite, auth.userId);
  if (limited) return limited;
  if (auth.isApiKey === true || auth.isOAuth === true) {
    return apiErrorResponse(403, 'Only the owner can roll back a persona personality on the site.', {
      route: ROUTE,
      code: ERROR_CODES.BROWSER_SESSION_REQUIRED,
    });
  }
  const fields = await readJsonObject(request, ROUTE);
  if (fields instanceof NextResponse) return fields;
  const body = RollbackPersonaPersonalityBodySchema.safeParse(fields);
  if (!body.success) {
    const issue = body.error.issues[0];
    return personaValidationError(ROUTE, `${issue?.path.join('.') ?? 'body'}: ${issue?.message ?? 'invalid'}`, 'body');
  }
  const personaId = checkPersonaScope(auth.personaIds, body.data.personaId, ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  try {
    const supabase = createSupabaseServiceClient();
    const target = await loadPersonaPersonalityVersion(supabase, auth.userId, personaId, body.data.version);
    const saved = await savePersonaPersonality({
      supabase,
      userId: auth.userId,
      personaId,
      markdown: target.markdown,
      author: 'owner',
      reason: null,
      evidencePostIds: null,
      restoredFrom: target.version,
      writeId: randomUUID(),
    });
    return NextResponse.json({
      success: true,
      personalityMarkdown: saved.markdown,
      personalityUpdatedAt: saved.updatedAt,
      version: saved.version,
      restoredFrom: target.version,
    });
  } catch (error) {
    return personalityStoreFailure(ROUTE, error);
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
