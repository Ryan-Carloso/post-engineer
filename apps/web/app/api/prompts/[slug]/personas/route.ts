import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { SetPromptPersonasBodySchema } from '@/lib/contracts/prompts';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { listPromptPersonas, PersonaPromptStoreError, setPromptPersonas } from '@/lib/persona-prompts';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { findOwnUserPrompt } from '@/lib/user-prompts';
import { promptNotFound, readJsonBody, resolvePromptManagerSlug } from '@/lib/user-prompts-http';

type RouteContext = { params: Promise<{ slug: string }> };

const GET_ROUTE = 'GET /api/prompts/[slug]/personas';
const PUT_ROUTE = 'PUT /api/prompts/[slug]/personas';
const PERSONA_SCOPE_DENIAL = 'A persona-scoped API key cannot manage a prompt with personas.';

function personaPromptFailure(route: string, error: unknown): NextResponse {
  if (error instanceof PersonaPromptStoreError) {
    logger.error('[persona-prompts] store failed', error, { route });
  } else {
    logger.error('[persona-prompts] unexpected failure', error, { route });
  }
  return apiErrorResponse(500, errorMessage(ERROR_CODES.INTERNAL_ERROR), {
    route,
    code: ERROR_CODES.INTERNAL_ERROR,
    leaveReportingToWrapper: true,
  });
}

async function getHandler(request: Request, context: RouteContext): Promise<NextResponse> {
  const target = await resolvePromptManagerSlug(request, context.params, GET_ROUTE, RATE_LIMITS.promptsRead, PERSONA_SCOPE_DENIAL);
  if (target instanceof NextResponse) return target;
  try {
    const db = createSupabaseServiceClient();
    const prompt = await findOwnUserPrompt(db, target.userId, target.slug);
    if (prompt === null) return promptNotFound(GET_ROUTE);
    const personas = await listPromptPersonas(db, prompt.id, target.userId);
    return NextResponse.json({ success: true, personas });
  } catch (error) {
    return personaPromptFailure(GET_ROUTE, error);
  }
}

async function putHandler(request: Request, context: RouteContext): Promise<NextResponse> {
  const target = await resolvePromptManagerSlug(request, context.params, PUT_ROUTE, RATE_LIMITS.promptsWrite, PERSONA_SCOPE_DENIAL);
  if (target instanceof NextResponse) return target;
  const parsed = await readJsonBody(request, SetPromptPersonasBodySchema, PUT_ROUTE);
  if (!parsed.ok) return parsed.response;
  const personaIds = [...new Set(parsed.body.personaIds)];
  try {
    const db = createSupabaseServiceClient();
    const outcome = await setPromptPersonas(db, target.userId, target.slug, personaIds);
    if (outcome.kind === 'not_found') return promptNotFound(PUT_ROUTE);
    if (outcome.kind === 'unknown_persona') {
      return apiErrorResponse(400, 'personaIds must reference your own personas.', {
        route: PUT_ROUTE,
        code: ERROR_CODES.VALIDATION_FAILED,
        field: 'personaIds',
      });
    }
    return NextResponse.json({ success: true, personas: outcome.personas });
  } catch (error) {
    return personaPromptFailure(PUT_ROUTE, error);
  }
}

export const GET = withApiErrorReporting(GET_ROUTE, getHandler, { getUserId: resolveReportingUserId });
export const PUT = withApiErrorReporting(PUT_ROUTE, putHandler, { getUserId: resolveReportingUserId });
