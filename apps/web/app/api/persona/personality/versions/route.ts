import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { checkPersonaScope, isMachineCaller, personaRouteSession, personaValidationError } from '@/lib/persona-route-auth';
import {
  ListPersonaPersonalityVersionsQuerySchema,
  PERSONA_PERSONALITY_VERSIONS_DEFAULT_LIMIT,
} from '@/lib/contracts/persona-personality';
import { firstIssue } from '@/lib/contracts/persona-memory';
import { listPersonaPersonalityVersions } from '@/lib/persona-personality-store';
import { personalityStoreFailure } from '@/lib/persona-personality-route';

const ROUTE = 'GET /api/persona/personality/versions';

async function getHandler(request: Request): Promise<NextResponse> {
  const auth = await personaRouteSession(request, ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.personaPersonality), auth.userId);
  if (limited) return limited;
  const query = ListPersonaPersonalityVersionsQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return personaValidationError(ROUTE, firstIssue(query.error, ''), 'query');
  const personaId = checkPersonaScope(auth.personaIds, query.data.personaId, ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  const supabase = isMachineCaller(auth) ? createSupabaseServiceClient() : await createSupabaseServerClient();
  try {
    const page = await listPersonaPersonalityVersions(supabase, {
      personaId,
      userId: auth.userId,
      limit: query.data.limit ?? PERSONA_PERSONALITY_VERSIONS_DEFAULT_LIMIT,
      before: query.data.before ?? null,
    });
    return NextResponse.json({ success: true, versions: page.versions, nextBefore: page.nextBefore });
  } catch (error) {
    return personalityStoreFailure(ROUTE, error);
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
