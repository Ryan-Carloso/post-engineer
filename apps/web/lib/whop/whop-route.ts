import 'server-only';

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/api-error';
import { isPersonaAllowed } from '@/lib/api-keys';
import { ERROR_CODES } from '@/lib/error-codes';
import { personaRouteSession, type PersonaRouteAuth } from '@/lib/persona-route-auth';
import { requireWebSession } from '@/lib/request-auth';
import { WhopServiceError } from './whop-errors';
import { WhopService } from './whop-service';

export const whopService = new WhopService();

export async function whopWebSession(request: Request, route: string): Promise<PersonaRouteAuth | NextResponse> {
  const session = await requireWebSession(request);
  if (session.error || !session.auth) {
    return session.error ?? apiErrorResponse(401, 'Authentication required.', { route });
  }
  return session.auth;
}

export async function whopCaller(request: Request, route: string): Promise<PersonaRouteAuth | NextResponse> {
  return personaRouteSession(request, route);
}

export function scopedPersona(auth: PersonaRouteAuth, personaId: string, route: string): string | NextResponse {
  if (!isPersonaAllowed(auth.personaIds ?? null, personaId)) {
    return apiErrorResponse(403, 'This API key cannot access this persona.', {
      route,
      code: ERROR_CODES.PERSONA_SCOPE_DENIED,
      field: 'personaId',
    });
  }
  return personaId;
}

export async function parseWhopBody<T extends z.ZodType>(
  request: Request,
  schema: T,
  route: string,
): Promise<z.infer<T> | NextResponse> {
  const body: unknown = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return apiErrorResponse(400, parsed.error.issues[0]?.message ?? 'Invalid request body.', {
      route,
      code: ERROR_CODES.VALIDATION_FAILED,
    });
  }
  return parsed.data;
}

export function whopErrorResponse(error: unknown, route: string): NextResponse {
  if (error instanceof WhopServiceError) {
    return apiErrorResponse(error.status, error.message, { route, code: error.code });
  }
  return apiErrorResponse(502, 'Whop request failed. Please retry.', { route, code: 'WHOP_UPSTREAM_FAILED', cause: error });
}

export const personaIdSchema = z.string().uuid();
