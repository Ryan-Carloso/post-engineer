import 'server-only';

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/api-error';
import { isPersonaAllowed } from '@/lib/api-keys';
import { ERROR_CODES } from '@/lib/error-codes';
import { personaRouteSession, type PersonaRouteAuth } from '@/lib/persona-route-auth';
import { WhopServiceError } from './whop-errors';
import { WhopService } from './whop-service';

let whopServiceInstance: WhopService | null = null;

export function whopService(): WhopService {
  whopServiceInstance ??= new WhopService();
  return whopServiceInstance;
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
    const issue = parsed.error.issues[0];
    return apiErrorResponse(400, issue === undefined ? 'Invalid request body.' : `${issue.path.join('.')}: ${issue.message}`, {
      route,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'body',
    });
  }
  return parsed.data;
}

export function whopErrorResponse(error: unknown, route: string): NextResponse {
  if (error instanceof WhopServiceError) {
    switch (error.status) {
      case 400:
        return apiErrorResponse(400, error.message, { route, code: error.code, field: 'personaId' });
      case 403:
        return apiErrorResponse(403, error.message, { route, code: error.code, field: 'personaId' });
      case 404:
        return apiErrorResponse(404, error.message, { route, code: error.code, field: 'personaId' });
      case 409:
        return apiErrorResponse(409, error.message, { route, code: error.code, field: 'personaId' });
      case 503:
        return apiErrorResponse(503, error.message, { route, code: error.code, field: 'personaId' });
      default:
        return apiErrorResponse(502, error.message, { route, code: error.code, field: 'personaId' });
    }
  }
  return apiErrorResponse(502, 'Whop request failed. Please retry.', { route, code: 'WHOP_UPSTREAM_FAILED', cause: error });
}

export const personaIdSchema = z.string().uuid();
