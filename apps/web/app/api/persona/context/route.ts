import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { parsePersonaIdQuery } from '@/lib/contracts/personas';
import { PERSONA_CONTEXT_MEMORY_LIMIT, PERSONA_CONTEXT_POST_LIMIT } from '@/lib/contracts/persona-memory';
import { checkPersonaScope, personaNotFound, personaRouteSession, personaValidationError } from '@/lib/persona-route-auth';
import { loadPersonaPersonality, type StoredPersonality } from '@/lib/persona-personality-store';
import { personalityStoreFailure } from '@/lib/persona-personality-route';
import { listMemories } from '@/lib/persona-memory-store';
import { recentPersonaPosts } from '@/lib/persona-context-posts';

const ROUTE = 'GET /api/persona/context';

async function getHandler(request: Request): Promise<NextResponse> {
  const auth = await personaRouteSession(request, ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.personaMemory), auth.userId);
  if (limited) return limited;
  const query = parsePersonaIdQuery(request.url);
  if (!query.ok) return personaValidationError(ROUTE, query.error, 'personaId');
  const personaId = checkPersonaScope(auth.personaIds, query.query.personaId, ROUTE);
  if (personaId instanceof NextResponse) return personaId;

  const supabase = createSupabaseServiceClient();
  let persona: StoredPersonality | null;
  try {
    persona = await loadPersonaPersonality(supabase, auth.userId, personaId);
  } catch (error) {
    return personalityStoreFailure(ROUTE, error);
  }
  if (persona === null) return personaNotFound(ROUTE);
  const [memories, recentPosts] = await Promise.all([
    listMemories(supabase, auth.userId, personaId, { limit: PERSONA_CONTEXT_MEMORY_LIMIT }),
    recentPersonaPosts(supabase, auth.userId, personaId, PERSONA_CONTEXT_POST_LIMIT, new Date()),
  ]);
  if (memories === null || recentPosts === null) {
    return apiErrorResponse(500, 'Failed to load the persona context.', { route: ROUTE, code: ERROR_CODES.INTERNAL_ERROR });
  }
  return NextResponse.json({
    success: true,
    persona: { id: personaId, name: persona.name },
    personalityMarkdown: persona.markdown,
    personalityUpdatedAt: persona.updatedAt,
    memories: memories.memories,
    recentPosts,
  });
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
