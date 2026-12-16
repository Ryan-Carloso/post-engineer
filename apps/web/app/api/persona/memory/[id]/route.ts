import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { isUuid } from '@/lib/schedule-slot-id';
import { UpdatePersonaMemoryBodySchema, firstIssue } from '@/lib/contracts/persona-memory';
import {
  checkPersonaScope,
  personaRouteSession,
  personaValidationError,
  type PersonaRouteAuth,
} from '@/lib/persona-route-auth';
import { MEMORY_COLUMNS, memoryFromRow } from '@/lib/persona-memory-store';
import { readJsonObject } from '@/lib/persona-memory-body';

const PATCH_ROUTE = 'PATCH /api/persona/memory/[id]';
const DELETE_ROUTE = 'DELETE /api/persona/memory/[id]';

type RouteContext = { params: Promise<{ id: string }> };

interface OwnedMemory {
  auth: PersonaRouteAuth;
  supabase: SupabaseClient;
  id: string;
}

function memoryNotFound(route: string): NextResponse {
  return apiErrorResponse(404, errorMessage(ERROR_CODES.PERSONA_MEMORY_NOT_FOUND), {
    route,
    code: ERROR_CODES.PERSONA_MEMORY_NOT_FOUND,
    field: 'id',
  });
}

function internalError(route: string, message: string): NextResponse {
  return apiErrorResponse(500, message, { route, code: ERROR_CODES.INTERNAL_ERROR });
}

async function resolveMemoryAuth(
  request: Request,
  context: RouteContext,
  route: string,
): Promise<{ auth: PersonaRouteAuth; id: string } | NextResponse> {
  const auth = await personaRouteSession(request, route);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, RATE_LIMITS.personaWrite, auth.userId);
  if (limited) return limited;
  const { id } = await context.params;
  if (!isUuid(id)) return personaValidationError(route, 'id must be a UUID.', 'id');
  return { auth, id };
}

async function lookupOwnedMemory(
  auth: PersonaRouteAuth,
  id: string,
  route: string,
): Promise<OwnedMemory | NextResponse> {
  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from('persona_memories')
    .select('id, persona_id')
    .eq('id', id)
    .eq('user_id', auth.userId)
    .maybeSingle();
  if (error) {
    logger.error('[api/persona/memory] lookup failed', { id, code: error.code });
    return internalError(route, 'Failed to load the persona memory.');
  }
  if (data === null) return memoryNotFound(route);
  const scoped = checkPersonaScope(auth.personaIds, data.persona_id, route);
  if (scoped instanceof NextResponse) return scoped;
  return { auth, supabase, id };
}

async function patchHandler(request: Request, context: RouteContext): Promise<NextResponse> {
  const resolved = await resolveMemoryAuth(request, context, PATCH_ROUTE);
  if (resolved instanceof NextResponse) return resolved;
  const raw = await readJsonObject(request, PATCH_ROUTE);
  if (raw instanceof NextResponse) return raw;
  const body = UpdatePersonaMemoryBodySchema.safeParse(raw);
  if (!body.success) return personaValidationError(PATCH_ROUTE, firstIssue(body.error, ''), 'body');
  const owned = await lookupOwnedMemory(resolved.auth, resolved.id, PATCH_ROUTE);
  if (owned instanceof NextResponse) return owned;

  const { data, error } = await owned.supabase
    .from('persona_memories')
    .update({ ...body.data, updated_at: new Date().toISOString() })
    .eq('id', owned.id)
    .eq('user_id', owned.auth.userId)
    .select(MEMORY_COLUMNS)
    .maybeSingle();
  if (error) {
    logger.error('[api/persona/memory] update failed', { id: owned.id, code: error.code });
    return internalError(PATCH_ROUTE, 'Failed to save the persona memory.');
  }
  const memory = memoryFromRow(data);
  if (memory === null) return memoryNotFound(PATCH_ROUTE);
  return NextResponse.json({ success: true, memory });
}

async function deleteHandler(request: Request, context: RouteContext): Promise<NextResponse> {
  const resolved = await resolveMemoryAuth(request, context, DELETE_ROUTE);
  if (resolved instanceof NextResponse) return resolved;
  const owned = await lookupOwnedMemory(resolved.auth, resolved.id, DELETE_ROUTE);
  if (owned instanceof NextResponse) return owned;
  const { data, error } = await owned.supabase
    .from('persona_memories')
    .delete()
    .eq('id', owned.id)
    .eq('user_id', owned.auth.userId)
    .select('id');
  if (error) {
    logger.error('[api/persona/memory] delete failed', { id: owned.id, code: error.code });
    return internalError(DELETE_ROUTE, 'Failed to delete the persona memory.');
  }
  if (!Array.isArray(data) || data.length === 0) return memoryNotFound(DELETE_ROUTE);
  return NextResponse.json({ success: true, id: owned.id });
}

export const PATCH = withApiErrorReporting(PATCH_ROUTE, patchHandler, { getUserId: resolveReportingUserId });
export const DELETE = withApiErrorReporting(DELETE_ROUTE, deleteHandler, { getUserId: resolveReportingUserId });
