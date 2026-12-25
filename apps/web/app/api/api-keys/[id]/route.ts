import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { logger } from '@/lib/logger';
import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { isUuid, parsePersonaScope, rejectUnownedPersonas, serializeKey } from '../key-input';
import { z } from 'zod';

const patchApiKeyBodySchema = z.object({
  name: z.string().optional(),
  personaIds: z.union([z.null(), z.array(z.string())]).optional(),
});

function parsePatchApiKeyBody(input: unknown): Record<string, unknown> | NextResponse {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return apiErrorResponse(400, 'Body must be a JSON object.', { route: 'PATCH /api/api-keys/[id]', field: 'body' });
  }
  if ('personas' in input) {
    return apiErrorResponse(400, 'Send personaIds instead of personas.', {
      route: 'PATCH /api/api-keys/[id]',
      field: 'personaIds',
    });
  }
  const parsed = patchApiKeyBodySchema.safeParse(input);
  if (parsed.success) return parsed.data as Record<string, unknown>;
  const field = parsed.error.issues[0]?.path[0];
  if (field === 'personaIds') {
    return apiErrorResponse(400, 'personaIds must be an array of persona IDs.', {
      route: 'PATCH /api/api-keys/[id]',
      field: 'personaIds',
    });
  }
  return apiErrorResponse(400, 'name is required.', { route: 'PATCH /api/api-keys/[id]', field: 'name' });
}

async function deleteHandler(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.apiKeyManage, auth.userId);
  if (limited) return limited;

  if (auth.isApiKey === true || auth.isOAuth === true) {
    return apiErrorResponse(403, 'API keys cannot manage API keys. Sign in to manage keys.', {
      route: 'DELETE /api/api-keys/[id]',
    });
  }

  const { id } = await context.params;
  if (typeof id !== 'string' || !isUuid(id)) {
    return apiErrorResponse(400, 'Invalid key ID.', { route: 'DELETE /api/api-keys/[id]', field: 'id' });
  }

  const supabase = createSupabaseServiceClient();
  const { error } = await supabase
    .from('user_api_keys')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', auth.userId);

  if (error) {
    logger.error('[api/api-keys] revoke failed', error);
    return apiErrorResponse(500, 'Failed to revoke API key.', {
      route: 'DELETE /api/api-keys/[id]',
      code: 'INTERNAL_ERROR',
    });
  }

  return NextResponse.json({ success: true });
}

async function patchHandler(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.apiKeyManage, auth.userId);
  if (limited) return limited;

  if (auth.isApiKey === true || auth.isOAuth === true) {
    return apiErrorResponse(403, 'API keys cannot edit API keys. Sign in to edit keys.', {
      route: 'PATCH /api/api-keys/[id]',
    });
  }

  const { id } = await params;
  if (typeof id !== 'string' || !isUuid(id)) {
    return apiErrorResponse(400, 'Invalid key ID.', { route: 'PATCH /api/api-keys/[id]', field: 'id' });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse(400, 'Body must be valid JSON.', { route: 'PATCH /api/api-keys/[id]', field: 'body' });
  }
  const parsedInput = parsePatchApiKeyBody(body);
  if (parsedInput instanceof NextResponse) return parsedInput;
  const input = parsedInput;

  const changes: { persona_ids?: string[] | null; name?: string } = {};
  if (input.name !== undefined) {
    if (typeof input.name !== 'string' || input.name.trim().length === 0) {
      return apiErrorResponse(400, 'name is required.', { route: 'PATCH /api/api-keys/[id]', field: 'name' });
    }
    const name = input.name.trim();
    if (name.length > 64) {
      return apiErrorResponse(400, 'name is too long.', { route: 'PATCH /api/api-keys/[id]', field: 'name' });
    }
    changes.name = name;
  }
  if (input.personaIds !== undefined) {
    const scope = parsePersonaScope(input.personaIds);
    if (!scope.ok) return apiErrorResponse(400, scope.error, { route: 'PATCH /api/api-keys/[id]', field: 'personaIds' });
    changes.persona_ids = scope.value;
  }
  if (Object.keys(changes).length === 0) {
    return apiErrorResponse(400, 'Send name and/or personaIds to change.', {
      route: 'PATCH /api/api-keys/[id]',
      field: 'body',
    });
  }

  const supabase = createSupabaseServiceClient();

  const { data: existing, error: lookupError } = await supabase
    .from('user_api_keys')
    .select('id, revoked_at')
    .eq('id', id)
    .eq('user_id', auth.userId)
    .maybeSingle();
  if (lookupError) {
    logger.error('[api/api-keys] update lookup failed', lookupError);
    return apiErrorResponse(500, 'Failed to update API key.', {
      route: 'PATCH /api/api-keys/[id]',
      code: 'INTERNAL_ERROR',
    });
  }
  if (!existing) {
    return apiErrorResponse(404, 'API key not found.', { route: 'PATCH /api/api-keys/[id]' });
  }
  if (existing.revoked_at !== null) {
    return apiErrorResponse(409, 'API key is revoked.', { route: 'PATCH /api/api-keys/[id]' });
  }

  if (changes.persona_ids !== undefined && changes.persona_ids !== null && changes.persona_ids.length > 0) {
    const rejection = await rejectUnownedPersonas(supabase, auth.userId, changes.persona_ids, 'PATCH /api/api-keys/[id]');
    if (rejection) return rejection;
  }

  const { data: updated, error: updateError } = await supabase
    .from('user_api_keys')
    .update(changes)
    .eq('id', id)
    .eq('user_id', auth.userId)
    .is('revoked_at', null)
    .select('id, name, key_prefix, persona_ids, created_at, last_used_at, revoked_at')
    .maybeSingle();
  if (updateError) {
    logger.error('[api/api-keys] update failed', updateError);
    return apiErrorResponse(500, 'Failed to update API key.', {
      route: 'PATCH /api/api-keys/[id]',
      code: 'INTERNAL_ERROR',
    });
  }
  if (!updated) {
    return apiErrorResponse(409, 'API key is revoked.', { route: 'PATCH /api/api-keys/[id]' });
  }

  return NextResponse.json({ success: true, key: serializeKey(updated) });
}

export const PATCH = withApiErrorReporting('PATCH /api/api-keys/[id]', patchHandler, { getUserId: resolveReportingUserId });
export const DELETE = withApiErrorReporting('DELETE /api/api-keys/[id]', deleteHandler, { getUserId: resolveReportingUserId });
