import { NextResponse } from 'next/server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, CALLER_RATE_LIMITS, RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { parsePersonaIdQuery } from '@/lib/contracts/personas';
import {
  PERSONA_PERSONALITY_FIELD_LAYERS,
  SetPersonaPersonalityBodySchema,
} from '@/lib/contracts/persona-personality';
import { diffPersonaPersonalityFields, parsePersonaPersonalityMarkdown } from '@/lib/contracts/persona-personality-markdown';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import {
  checkPersonaScope,
  isMachineCaller,
  personaNotFound,
  personaRouteSession,
  personaValidationError,
  type PersonaRouteAuth,
} from '@/lib/persona-route-auth';
import { readJsonObject } from '@/lib/persona-memory-body';
import { loadPersonaPersonality, savePersonaPersonality } from '@/lib/persona-personality-store';
import { personalityStoreFailure } from '@/lib/persona-personality-route';
import { firstIssue } from '@/lib/contracts/persona-memory';

const GET_ROUTE = 'GET /api/persona/personality';
const PUT_ROUTE = 'PUT /api/persona/personality';
const BODY_MAX_BYTES = 80 * 1024;

async function getHandler(request: Request): Promise<NextResponse> {
  const auth = await personaRouteSession(request, GET_ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.personaPersonality), auth.userId);
  if (limited) return limited;
  const query = parsePersonaIdQuery(request.url);
  if (!query.ok) return personaValidationError(GET_ROUTE, query.error, 'personaId');
  const personaId = checkPersonaScope(auth.personaIds, query.query.personaId, GET_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  const supabase = isMachineCaller(auth) ? createSupabaseServiceClient() : await createSupabaseServerClient();
  try {
    const loaded = await loadPersonaPersonality(supabase, auth.userId, personaId);
    if (loaded === null) return personaNotFound(GET_ROUTE);
    return NextResponse.json({
      success: true,
      personalityMarkdown: loaded.markdown,
      personalityUpdatedAt: loaded.updatedAt,
      version: loaded.version,
    });
  } catch (error) {
    return personalityStoreFailure(GET_ROUTE, error);
  }
}

function coreChangesError(route: string) {
  return apiErrorResponse(409, 'Core personality changes must be proposed with persona_personality_write (action: propose).', {
    route,
    code: ERROR_CODES.PERSONA_PERSONALITY_CORE_REQUIRES_PROPOSE,
    field: 'markdown',
  });
}

async function machineCoreChangeBlock(
  auth: PersonaRouteAuth,
  supabase: Parameters<typeof loadPersonaPersonality>[0],
  personaId: string,
  next: Parameters<typeof diffPersonaPersonalityFields>[1],
): Promise<NextResponse | null> {
  if (!isMachineCaller(auth)) return null;
  const current = await loadPersonaPersonality(supabase, auth.userId, personaId);
  if (current === null) return personaNotFound(PUT_ROUTE);
  const currentParsed = parsePersonaPersonalityMarkdown(current.markdown);
  if (!currentParsed.ok) return coreChangesError(PUT_ROUTE);
  const changed = diffPersonaPersonalityFields(currentParsed.value, next);
  if (changed.some((item) => PERSONA_PERSONALITY_FIELD_LAYERS[item.field] === 'core')) return coreChangesError(PUT_ROUTE);
  return null;
}

async function putHandler(request: Request): Promise<NextResponse> {
  const auth = await personaRouteSession(request, PUT_ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaWrite, auth.userId);
  if (limited) return limited;
  const raw = await readJsonObject(request, PUT_ROUTE, BODY_MAX_BYTES);
  if (raw instanceof NextResponse) return raw;
  const body = SetPersonaPersonalityBodySchema.safeParse(raw);
  if (!body.success) return personaValidationError(PUT_ROUTE, firstIssue(body.error, 'body'), 'body');
  const personaId = checkPersonaScope(auth.personaIds, body.data.personaId, PUT_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  const parsed = parsePersonaPersonalityMarkdown(body.data.markdown);
  if (!parsed.ok) return personaValidationError(PUT_ROUTE, parsed.error, 'markdown');
  if (parsed.value === null && body.data.reason !== undefined) {
    return personaValidationError(PUT_ROUTE, 'reason: a cleared personality takes no reason', 'reason');
  }
  const supabase = isMachineCaller(auth) ? createSupabaseServiceClient() : await createSupabaseServerClient();
  try {
    const blocked = await machineCoreChangeBlock(auth, supabase, personaId, parsed.value);
    if (blocked) return blocked;
    const saved = await savePersonaPersonality({
      supabase,
      userId: auth.userId,
      personaId,
      markdown: body.data.markdown,
      author: isMachineCaller(auth) ? 'agent' : 'owner',
      reason: body.data.reason ?? null,
      evidencePostIds: null,
      restoredFrom: null,
      writeId: body.data.writeId,
      expectedVersion: body.data.expectedVersion,
    });
    return NextResponse.json({
      success: true,
      personalityMarkdown: saved.markdown,
      personalityUpdatedAt: saved.updatedAt,
      version: saved.version,
    });
  } catch (error) {
    return personalityStoreFailure(PUT_ROUTE, error);
  }
}

export const GET = withApiErrorReporting(GET_ROUTE, getHandler, { getUserId: resolveReportingUserId });
export const PUT = withApiErrorReporting(PUT_ROUTE, putHandler, { getUserId: resolveReportingUserId });
