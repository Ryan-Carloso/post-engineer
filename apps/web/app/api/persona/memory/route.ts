import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, CALLER_RATE_LIMITS, RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import {
  AddPersonaMemoryBodySchema,
  ListPersonaMemoriesQuerySchema,
  PERSONA_MEMORY_LIST_DEFAULT_LIMIT,
  PERSONA_MEMORY_MAX_PER_PERSONA,
  firstIssue,
} from '@/lib/contracts/persona-memory';
import {
  checkPersonaScope,
  isMachineCaller,
  personaNotFound,
  personaRouteSession,
  personaValidationError,
} from '@/lib/persona-route-auth';
import { MEMORY_COLUMNS, listMemories, memoryFromRow, personaExists } from '@/lib/persona-memory-store';
import { readJsonObject } from '@/lib/persona-memory-body';

const GET_ROUTE = 'GET /api/persona/memory';
const POST_ROUTE = 'POST /api/persona/memory';

function internalError(route: string, message: string): NextResponse {
  return apiErrorResponse(500, message, { route, code: ERROR_CODES.INTERNAL_ERROR });
}

async function getHandler(request: Request): Promise<NextResponse> {
  const auth = await personaRouteSession(request, GET_ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.personaMemory), auth.userId);
  if (limited) return limited;

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const query = ListPersonaMemoriesQuerySchema.safeParse(params);
  if (!query.success) return personaValidationError(GET_ROUTE, firstIssue(query.error, ''), 'query');
  const personaId = checkPersonaScope(auth.personaIds, query.data.personaId, GET_ROUTE);
  if (personaId instanceof NextResponse) return personaId;

  const supabase = createSupabaseServiceClient();
  const exists = await personaExists(supabase, auth.userId, personaId);
  if (exists === null) return internalError(GET_ROUTE, 'Failed to load persona.');
  if (!exists) return personaNotFound(GET_ROUTE);
  const listed = await listMemories(supabase, auth.userId, personaId, {
    kind: query.data.kind,
    limit: query.data.limit ?? PERSONA_MEMORY_LIST_DEFAULT_LIMIT,
  });
  if (listed === null) return internalError(GET_ROUTE, 'Failed to load persona memories.');
  return NextResponse.json({ success: true, memories: listed.memories, total: listed.total });
}

async function postHandler(request: Request): Promise<NextResponse> {
  const auth = await personaRouteSession(request, POST_ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaWrite, auth.userId);
  if (limited) return limited;

  const raw = await readJsonObject(request, POST_ROUTE);
  if (raw instanceof NextResponse) return raw;
  const body = AddPersonaMemoryBodySchema.safeParse(raw);
  if (!body.success) return personaValidationError(POST_ROUTE, firstIssue(body.error, ''), 'body');
  const personaId = checkPersonaScope(auth.personaIds, body.data.personaId, POST_ROUTE);
  if (personaId instanceof NextResponse) return personaId;

  const supabase = createSupabaseServiceClient();
  const exists = await personaExists(supabase, auth.userId, personaId);
  if (exists === null) return internalError(POST_ROUTE, 'Failed to load persona.');
  if (!exists) return personaNotFound(POST_ROUTE);

  const counted = await supabase
    .from('persona_memories')
    .select('id', { count: 'exact', head: true })
    .eq('persona_id', personaId)
    .eq('user_id', auth.userId);
  if (counted.error) {
    logger.error('[api/persona/memory] count failed', { personaId, code: counted.error.code });
    return internalError(POST_ROUTE, 'Failed to save the persona memory.');
  }
  if ((counted.count ?? 0) >= PERSONA_MEMORY_MAX_PER_PERSONA) {
    return apiErrorResponse(
      409,
      formatErrorMessage(ERROR_CODES.PERSONA_MEMORY_LIMIT_REACHED, { limit: PERSONA_MEMORY_MAX_PER_PERSONA }),
      { route: POST_ROUTE, code: ERROR_CODES.PERSONA_MEMORY_LIMIT_REACHED },
    );
  }

  const { data, error } = await supabase
    .from('persona_memories')
    .insert({
      persona_id: personaId,
      user_id: auth.userId,
      kind: body.data.kind,
      content: body.data.content,
      source: body.data.source ?? (isMachineCaller(auth) ? 'agent' : 'web'),
      pinned: body.data.pinned ?? false,
    })
    .select(MEMORY_COLUMNS)
    .single();
  const memory = error ? null : memoryFromRow(data);
  if (memory === null) {
    logger.error('[api/persona/memory] insert failed', { personaId, code: error?.code ?? 'bad_row' });
    return internalError(POST_ROUTE, 'Failed to save the persona memory.');
  }
  return NextResponse.json({ success: true, memory }, { status: 201 });
}

export const GET = withApiErrorReporting(GET_ROUTE, getHandler, { getUserId: resolveReportingUserId });
export const POST = withApiErrorReporting(POST_ROUTE, postHandler, { getUserId: resolveReportingUserId });
