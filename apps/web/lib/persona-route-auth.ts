import 'server-only';

import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { isPersonaAllowed } from '@/lib/api-keys';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { isUuid } from '@/lib/schedule-slot-id';

export interface PersonaRouteAuth {
  userId: string;
  isApiKey?: boolean;
  isOAuth?: boolean;
  personaIds?: string[] | null;
  keyId?: string;
}

export function personaValidationError(route: string, message: string, field: string): NextResponse {
  return apiErrorResponse(400, message, { route, code: ERROR_CODES.VALIDATION_FAILED, field });
}

export function personaNotFound(route: string): NextResponse {
  return apiErrorResponse(404, 'Persona not found.', { route, code: ERROR_CODES.PERSONA_NOT_FOUND, field: 'personaId' });
}

export function isMachineCaller(auth: PersonaRouteAuth): boolean {
  return auth.isApiKey === true || auth.isOAuth === true;
}

export async function personaRouteSession(request: Request, route: string): Promise<PersonaRouteAuth | NextResponse> {
  const session = await requireSupabaseSession(request);
  if (session.error || !session.auth) {
    return session.error ?? apiErrorResponse(401, 'Authentication required.', { route });
  }
  return session.auth;
}

export function checkPersonaScope(personaIds: string[] | null | undefined, personaId: unknown, route: string): string | NextResponse {
  if (typeof personaId !== 'string' || personaId.length === 0) {
    return personaValidationError(route, 'personaId is required.', 'personaId');
  }
  if (!isUuid(personaId)) return personaValidationError(route, 'personaId must be a UUID.', 'personaId');
  if (!isPersonaAllowed(personaIds ?? null, personaId)) {
    return apiErrorResponse(403, 'This API key cannot access this persona.', {
      route,
      code: ERROR_CODES.PERSONA_SCOPE_DENIED,
      field: 'personaId',
    });
  }
  return personaId;
}
