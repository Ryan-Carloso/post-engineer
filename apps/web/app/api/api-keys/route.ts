import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { generateRawApiKey, hashApiKey, extractKeyPrefix } from '@/lib/api-keys';
import { serializeKey } from './key-input';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { z } from 'zod';
import { readRequestJson } from '@/lib/request-body';

interface CreateKeyBody {
  name?: unknown;
}

const createApiKeyBodySchema = z.object({
  name: z.string().optional(),
});

function parseCreateApiKeyBody(
  rawBody: unknown,
): { ok: true; body: CreateKeyBody } | { ok: false; error: string; field: string } {
  if (typeof rawBody !== 'object' || rawBody === null || Array.isArray(rawBody)) {
    return { ok: false, error: 'Body must be a JSON object.', field: 'body' };
  }
  if ('personas' in rawBody || 'personaIds' in rawBody) {
    return { ok: false, error: 'personaIds is no longer supported; API keys access all of your personas.', field: 'personaIds' };
  }
  const parsed = createApiKeyBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return { ok: false, error: 'name must be text.', field: 'name' };
  }
  return { ok: true, body: parsed.data as CreateKeyBody };
}

async function readCreateApiKeyBody(request: Request): Promise<CreateKeyBody | NextResponse> {
  const read = await readRequestJson(request, 'POST /api/api-keys', {
    malformed: () => apiErrorResponse(400, 'Body must be valid JSON.', { route: 'POST /api/api-keys', field: 'body' }),
  });
  if (!read.ok) return read.response;
  const rawBody = read.value;
  const parsedBody = parseCreateApiKeyBody(rawBody);
  if (!parsedBody.ok) {
    return apiErrorResponse(400, parsedBody.error, { route: 'POST /api/api-keys', field: parsedBody.field });
  }
  return parsedBody.body;
}

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.apiKeyList, auth.userId);
  if (limited) return limited;

  if (auth.isApiKey === true || auth.isOAuth === true) {
    return apiErrorResponse(403, 'API keys cannot manage API keys. Sign in to manage keys.', {
      route: 'GET /api/api-keys',
    });
  }

  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from('user_api_keys')
    .select('id, name, key_prefix, created_at, last_used_at, revoked_at')
    .eq('user_id', auth.userId)
    .order('created_at', { ascending: false });

  if (error) {
    logger.error('[api/api-keys] list failed', error);
    return apiErrorResponse(500, 'Failed to list API keys.', {
      route: 'GET /api/api-keys',
      code: 'INTERNAL_ERROR',
    });
  }

  return NextResponse.json({
    success: true,
    keys: (data ?? []).map((row) => serializeKey(row)),
  });
}

async function postHandler(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.apiKeyManage);
  if (limited) return limited;

  const { auth, error: authError } = await requireSupabaseSession(request, { confirmSession: true });
  if (authError || !auth) return authError;

  if (auth.isApiKey === true || auth.isOAuth === true) {
    return apiErrorResponse(403, 'API keys cannot manage API keys. Sign in to manage keys.', {
      route: 'POST /api/api-keys',
    });
  }

  const bodyOrError = await readCreateApiKeyBody(request);
  if (bodyOrError instanceof NextResponse) return bodyOrError;
  const body = bodyOrError;

  const name =
    typeof body.name === 'string' && body.name.trim().length > 0
      ? body.name.trim()
      : 'Default API Key';
  if (name.length > 64) {
    return apiErrorResponse(400, 'name is too long.', { route: 'POST /api/api-keys', field: 'name' });
  }

  const supabase = createSupabaseServiceClient();
  const rawKey = generateRawApiKey();

  const { data, error } = await supabase
    .from('user_api_keys')
    .insert({
      user_id: auth.userId,
      name,
      key_hash: hashApiKey(rawKey),
      key_prefix: extractKeyPrefix(rawKey),
    })
    .select('id, name, key_prefix, created_at')
    .single();

  if (error || !data) {
    logger.error('[api/api-keys] create failed', error);
    return apiErrorResponse(500, 'Failed to create API key.', {
      route: 'POST /api/api-keys',
      code: 'INTERNAL_ERROR',
    });
  }

  return NextResponse.json(
    {
      success: true,
      key: rawKey,
      id: data.id,
      name: data.name,
      keyPrefix: data.key_prefix,
      createdAt: data.created_at,
    },
    { status: 201 },
  );
}

export const GET = withApiErrorReporting('GET /api/api-keys', getHandler, { getUserId: resolveReportingUserId, reportSuccess: false });
export const POST = withApiErrorReporting('POST /api/api-keys', postHandler, { getUserId: resolveReportingUserId });
