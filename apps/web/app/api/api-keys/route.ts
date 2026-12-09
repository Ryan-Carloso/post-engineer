import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { generateRawApiKey, hashApiKey, extractKeyPrefix, isApprovalMode } from '@/lib/api-keys';
import { parseApprovalMode, parsePersonaScope, rejectUnownedPersonas, serializeKey } from './key-input';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { z } from 'zod';

interface CreateKeyBody {
  name?: unknown;
  personaIds?: unknown;
  approvalMode?: unknown;
}

const createApiKeyBodySchema = z.object({
  name: z.string().optional(),
  personaIds: z.union([z.null(), z.array(z.string())]).optional(),
  approvalMode: z.union([z.enum(['approval', 'yolo']), z.null()]).optional(),
});

function parseCreateApiKeyBody(rawBody: unknown): { ok: true; body: CreateKeyBody } | { ok: false; error: string } {
  if (typeof rawBody !== 'object' || rawBody === null || Array.isArray(rawBody)) {
    return { ok: false, error: 'Body must be a JSON object.' };
  }
  if ('personas' in rawBody) {
    return { ok: false, error: 'Send personaIds and approvalMode instead of personas.' };
  }
  const parsed = createApiKeyBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    if (field === 'personaIds') return { ok: false, error: 'personaIds must be an array of persona IDs.' };
    if (field === 'approvalMode') return { ok: false, error: 'approvalMode must be "yolo" or "approval".' };
    return { ok: false, error: 'name must be text.' };
  }
  return { ok: true, body: parsed.data as CreateKeyBody };
}

async function readCreateApiKeyBody(request: Request): Promise<CreateKeyBody | NextResponse> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ success: false, error: 'Body must be valid JSON.' }, { status: 400 });
  }
  const parsedBody = parseCreateApiKeyBody(rawBody);
  if (!parsedBody.ok) {
    return NextResponse.json({ success: false, error: parsedBody.error }, { status: 400 });
  }
  return parsedBody.body;
}

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.apiKeyList, auth.userId);
  if (limited) return limited;

  if (auth.isApiKey === true || auth.isOAuth === true) {
    return NextResponse.json(
      { success: false, error: 'API keys cannot manage API keys. Sign in to manage keys.' },
      { status: 403 },
    );
  }

  const supabase = createSupabaseServiceClient();
  const { data, error } = await supabase
    .from('user_api_keys')
    .select('id, name, key_prefix, persona_ids, approval_mode, created_at, last_used_at, revoked_at')
    .eq('user_id', auth.userId)
    .order('created_at', { ascending: false });

  if (error) {
    logger.error('[api/api-keys] list failed', error);
    return NextResponse.json(
      { success: false, error: 'Failed to list API keys.' },
      { status: 500 },
    );
  }

  return NextResponse.json({
    success: true,
    keys: (data ?? []).map((row) => serializeKey(row)),
  });
}

async function postHandler(request: Request): Promise<NextResponse> {
  const limited = await applyRateLimit(request, RATE_LIMITS.apiKeyManage);
  if (limited) return limited;

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;

  if (auth.isApiKey === true || auth.isOAuth === true) {
    return NextResponse.json(
      { success: false, error: 'API keys cannot manage API keys. Sign in to manage keys.' },
      { status: 403 },
    );
  }

  const bodyOrError = await readCreateApiKeyBody(request);
  if (bodyOrError instanceof NextResponse) return bodyOrError;
  const body = bodyOrError;

  const name =
    typeof body.name === 'string' && body.name.trim().length > 0
      ? body.name.trim()
      : 'Default API Key';
  if (name.length > 64) {
    return NextResponse.json({ success: false, error: 'name is too long.' }, { status: 400 });
  }

  const scope = parsePersonaScope(body.personaIds);
  if (!scope.ok) {
    return NextResponse.json(
      { success: false, error: scope.error },
      { status: 400 },
    );
  }

  const mode =
    body.approvalMode === undefined || body.approvalMode === null
      ? ({ ok: true, value: 'approval' } as const)
      : parseApprovalMode(body.approvalMode);
  if (!mode.ok) {
    return NextResponse.json(
      { success: false, error: mode.error },
      { status: 400 },
    );
  }

  const supabase = createSupabaseServiceClient();

  if (scope.value !== null) {
    const rejection = await rejectUnownedPersonas(supabase, auth.userId, scope.value);
    if (rejection) return rejection;
  }

  const rawKey = generateRawApiKey();

  const { data, error } = await supabase
    .from('user_api_keys')
    .insert({
      user_id: auth.userId,
      name,
      key_hash: hashApiKey(rawKey),
      key_prefix: extractKeyPrefix(rawKey),
      persona_ids: scope.value,
      approval_mode: mode.value,
    })
    .select('id, name, key_prefix, persona_ids, approval_mode, created_at')
    .single();

  if (error || !data) {
    logger.error('[api/api-keys] create failed', error);
    return NextResponse.json(
      { success: false, error: 'Failed to create API key.' },
      { status: 500 },
    );
  }

  return NextResponse.json(
    {
      success: true,
      key: rawKey,
      id: data.id,
      name: data.name,
      keyPrefix: data.key_prefix,
      personaIds: Array.isArray(data.persona_ids) ? data.persona_ids : null,
      approvalMode: isApprovalMode(data.approval_mode) ? data.approval_mode : 'approval',
      createdAt: data.created_at,
    },
    { status: 201 },
  );
}

export const GET = withApiErrorReporting('GET /api/api-keys', getHandler, { getUserId: resolveReportingUserId });
export const POST = withApiErrorReporting('POST /api/api-keys', postHandler, { getUserId: resolveReportingUserId });
