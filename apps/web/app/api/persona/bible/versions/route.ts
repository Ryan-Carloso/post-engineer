import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { checkPersonaScope, isMachineCaller, personaValidationError } from '@/lib/persona-route-auth';
import {
  ListPersonaBibleVersionsQuerySchema,
  PERSONA_BIBLE_VERSIONS_DEFAULT_LIMIT,
} from '@/lib/contracts/persona-bible';
import { listPersonaBibleVersions } from '@/lib/persona-bible-versions-store';

const ROUTE = 'GET /api/persona/bible/versions';

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError) return authError;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.personaBible), auth.userId);
  if (limited) return limited;

  const query = ListPersonaBibleVersionsQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) {
    const issue = query.error.issues[0];
    const field = typeof issue?.path[0] === 'string' ? issue.path[0] : 'query';
    return personaValidationError(ROUTE, `${field}: ${issue?.message ?? 'invalid'}`, field);
  }
  const personaId = checkPersonaScope(auth.personaIds, query.data.personaId, ROUTE);
  if (personaId instanceof NextResponse) return personaId;

  const supabase = isMachineCaller(auth) ? createSupabaseServiceClient() : await createSupabaseServerClient();
  const page = await listPersonaBibleVersions(
    supabase,
    {
      personaId,
      userId: auth.userId,
      limit: query.data.limit ?? PERSONA_BIBLE_VERSIONS_DEFAULT_LIMIT,
      before: query.data.before ?? null,
    },
    ROUTE,
  );
  if (page instanceof NextResponse) return page;
  return NextResponse.json({ success: true, versions: page.versions, nextBefore: page.nextBefore });
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
