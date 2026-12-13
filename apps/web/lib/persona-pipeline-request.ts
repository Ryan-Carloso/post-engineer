import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { isPersonaAllowed, storedPersonaIds } from '@/lib/api-keys';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { isUuid } from '@/lib/schedule-slot-id';
import { readBoundedText } from '@/lib/oauth/dcr-limits';
import { PipelineNameSchema, PipelineNodeSchema, PipelineSlugSchema } from '@/lib/contracts/persona-pipeline';

export interface PipelineCaller {
  userId: string;
  personaIds: string[] | null;
  machine: boolean;
}

export async function pipelineCaller(request: Request, route: string): Promise<PipelineCaller | NextResponse> {
  const session = await requireSupabaseSession(request);
  if (session.error || !session.auth) {
    return session.error ?? apiErrorResponse(401, 'Authentication required.', { route });
  }
  const auth = session.auth;
  const machine = auth.isApiKey === true || auth.isOAuth === true;
  const personaIds = auth.isApiKey === true ? storedPersonaIds(auth.personaIds) : null;
  return { userId: auth.userId, personaIds, machine };
}

export function requirePersona(caller: PipelineCaller, personaId: unknown, route: string): string | NextResponse {
  if (typeof personaId !== 'string' || personaId.length === 0) {
    return apiErrorResponse(400, 'personaId is required.', { route, code: ERROR_CODES.VALIDATION_FAILED, field: 'personaId' });
  }
  if (!isUuid(personaId)) {
    return apiErrorResponse(400, 'personaId must be a UUID.', { route, code: ERROR_CODES.VALIDATION_FAILED, field: 'personaId' });
  }
  if (!isPersonaAllowed(caller.personaIds, personaId)) {
    return apiErrorResponse(403, 'This API key cannot access this persona.', {
      route,
      code: ERROR_CODES.PERSONA_SCOPE_DENIED,
      field: 'personaId',
    });
  }
  return personaId;
}

export function requireNodeId(value: unknown, route: string): string | NextResponse {
  const parsed = PipelineNodeSchema.shape.id.safeParse(value);
  if (!parsed.success) {
    return apiErrorResponse(400, 'nodeId must be a short id.', { route, code: ERROR_CODES.VALIDATION_FAILED, field: 'nodeId' });
  }
  return parsed.data;
}

export function requireClaimToken(value: unknown, route: string): string | NextResponse {
  if (typeof value !== 'string' || !isUuid(value)) {
    return apiErrorResponse(400, 'claimToken must be the token the claim returned.', {
      route,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'claimToken',
    });
  }
  return value;
}

export function requireItemId(value: unknown, route: string): string | NextResponse {
  if (typeof value !== 'string' || !isUuid(value)) {
    return apiErrorResponse(400, 'itemId must be a UUID.', { route, code: ERROR_CODES.VALIDATION_FAILED, field: 'itemId' });
  }
  return value;
}

export async function readJsonObject(request: Request, route: string, maxBytes: number): Promise<Record<string, unknown> | NextResponse> {
  const text = await readBoundedText(request, maxBytes);
  if (!text.ok) {
    return apiErrorResponse(400, `body: at most ${maxBytes} bytes`, { route, code: ERROR_CODES.VALIDATION_FAILED, field: 'body' });
  }
  let body: unknown;
  try {
    body = JSON.parse(text.text);
  } catch {
    return apiErrorResponse(400, 'Request body must be valid JSON.', { route, code: ERROR_CODES.VALIDATION_FAILED, field: 'body' });
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return apiErrorResponse(400, 'Request body must be a JSON object.', { route, code: ERROR_CODES.VALIDATION_FAILED, field: 'body' });
  }
  return body as Record<string, unknown>;
}

export function unknownField(fields: Record<string, unknown>, allowed: readonly string[], route: string): NextResponse | null {
  const extra = Object.keys(fields).find((key) => !allowed.includes(key));
  if (extra === undefined) return null;
  return apiErrorResponse(400, 'body: unknown field', { route, code: ERROR_CODES.VALIDATION_FAILED, field: extra });
}

export interface PipelineTarget {
  slug: string | null;
  name: string | null;
  isDefault: boolean | null;
}

export function parsePipelineTarget(
  fields: { pipeline?: unknown; name?: unknown; isDefault?: unknown },
  route: string,
): PipelineTarget | NextResponse {
  let slug: string | null = null;
  if (fields.pipeline !== undefined && fields.pipeline !== null) {
    const parsed = PipelineSlugSchema.safeParse(fields.pipeline);
    if (!parsed.success) {
      return apiErrorResponse(400, 'pipeline must be a short slug.', {
        route,
        code: ERROR_CODES.VALIDATION_FAILED,
        field: 'pipeline',
      });
    }
    slug = parsed.data;
  }
  let name: string | null = null;
  if (fields.name !== undefined) {
    const parsed = PipelineNameSchema.safeParse(fields.name);
    if (!parsed.success) {
      return apiErrorResponse(400, 'name must be 1-60 characters of plain text.', {
        route,
        code: ERROR_CODES.VALIDATION_FAILED,
        field: 'name',
      });
    }
    name = parsed.data;
  }
  if (fields.isDefault !== undefined && typeof fields.isDefault !== 'boolean') {
    return apiErrorResponse(400, 'isDefault must be true or false.', {
      route,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'isDefault',
    });
  }
  return { slug, name, isDefault: fields.isDefault === undefined ? null : (fields.isDefault as boolean) };
}

export function pipelineSlugFromQuery(url: string): string | null | undefined {
  const raw = new URL(url).searchParams.get('pipeline');
  if (raw === null) return null;
  const parsed = PipelineSlugSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}
