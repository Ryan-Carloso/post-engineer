import { NextResponse } from 'next/server';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { generateRawApiKey, hashApiKey, extractKeyPrefix, isApprovalMode } from '@/lib/api-keys';
import { LEGACY_APPROVAL_SCOPES, PIPELINE_SCOPES, type PipelineScope } from '@/lib/pipeline-contract';
import { approvalModeForGrants, grantsFromRows, parsePersonaGrants, replaceKeyGrants, type PermissionRow, type PersonaGrant } from '@/lib/pipeline-permissions';
import { parseApprovalMode, parsePersonaScope, listOwnedPersonaIds, rejectUnownedPersonas, serializeKey } from './key-input';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { z } from 'zod';

interface CreateKeyBody {
  name?: unknown;
  personaIds?: unknown;
  approvalMode?: unknown;
  personas?: unknown;
}

const createApiKeyBodySchema = z.object({
  name: z.string().optional(),
  personaIds: z.union([z.null(), z.array(z.string())]).optional(),
  approvalMode: z.union([z.enum(['approval', 'yolo']), z.null()]).optional(),
  personas: z.unknown().optional(),
});

function parseCreateApiKeyBody(rawBody: unknown): { ok: true; body: CreateKeyBody } | { ok: false; error: string } {
  if (typeof rawBody !== 'object' || rawBody === null || Array.isArray(rawBody)) {
    return { ok: false, error: 'Body must be a JSON object.' };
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

  const rows = data ?? [];
  const ids = rows.map((row) => row.id as string);
  let grants = new Map<string, PersonaGrant[]>();
  if (ids.length > 0) {
    const permissions = await supabase
      .from('api_key_persona_permissions')
      .select('api_key_id, persona_id, scopes, requires_approval')
      .in('api_key_id', ids);
    if (permissions.error) {
      logger.error('[api/api-keys] permissions list failed', permissions.error);
      return NextResponse.json({ success: false, error: 'Failed to list API keys.' }, { status: 500 });
    }
    grants = grantsFromRows((permissions.data ?? []) as PermissionRow[]);
  }

  return NextResponse.json({
    success: true,
    keys: rows.map((row) => ({ ...serializeKey(row), personaPermissions: grants.get(row.id as string) ?? [] })),
  });
}

async function createWithGrants(userId: string, body: CreateKeyBody): Promise<NextResponse> {
  if (body.personaIds !== undefined || body.approvalMode !== undefined) {
    return NextResponse.json({ success: false, error: 'Send personas, or personaIds and approvalMode, not both.' }, { status: 400 });
  }
  if (typeof body.name !== 'string' || body.name.trim().length === 0) {
    return NextResponse.json({ success: false, error: 'name is required.' }, { status: 400 });
  }
  const name = body.name.trim();
  if (name.length > 64) {
    return NextResponse.json({ success: false, error: 'name is too long.' }, { status: 400 });
  }
  const parsed = parsePersonaGrants(body.personas);
  if (!parsed.ok) return NextResponse.json({ success: false, error: parsed.error }, { status: 400 });
  const supabase = createSupabaseServiceClient();
  const personaIds = parsed.grants.map((grant) => grant.personaId);
  if (personaIds.length > 0) {
    const rejection = await rejectUnownedPersonas(supabase, userId, personaIds);
    if (rejection) return rejection;
  }
  const rawKey = generateRawApiKey();
  const { data, error } = await supabase
    .from('user_api_keys')
    .insert({
      user_id: userId,
      name,
      key_hash: hashApiKey(rawKey),
      key_prefix: extractKeyPrefix(rawKey),
      persona_ids: personaIds,
      approval_mode: approvalModeForGrants(parsed.grants),
    })
    .select('id, name, key_prefix, persona_ids, approval_mode, created_at')
    .single();
  if (error || !data) {
    logger.error('[api/api-keys] create failed', error);
    return NextResponse.json({ success: false, error: 'Failed to create API key.' }, { status: 500 });
  }
  const saved = await replaceKeyGrants(supabase, data.id as string, parsed.grants);
  if (saved) {
    return NextResponse.json({ success: false, error: 'Failed to save API key permissions.' }, { status: 500 });
  }
  return NextResponse.json(
    {
      success: true,
      key: rawKey,
      id: data.id,
      name: data.name,
      keyPrefix: data.key_prefix,
      personaIds,
      personaPermissions: parsed.grants,
      approvalMode: isApprovalMode(data.approval_mode) ? data.approval_mode : 'approval',
      createdAt: data.created_at,
    },
    { status: 201 },
  );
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

  if (body.personas !== undefined) {
    return createWithGrants(auth.userId, body);
  }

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
  const keyHash = hashApiKey(rawKey);
  const keyPrefix = extractKeyPrefix(rawKey);

  const { data, error } = await supabase
    .from('user_api_keys')
    .insert({
      user_id: auth.userId,
      name,
      key_hash: keyHash,
      key_prefix: keyPrefix,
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

  const scopes: PipelineScope[] = mode.value === 'yolo' ? [...PIPELINE_SCOPES] : [...LEGACY_APPROVAL_SCOPES];
  const grantPersonaIds = scope.value ?? (await listOwnedPersonaIds(supabase, auth.userId));
  if (grantPersonaIds === null) {
    return NextResponse.json({ success: false, error: 'Failed to create API key.' }, { status: 500 });
  }
  const grants: PersonaGrant[] = grantPersonaIds.map((personaId) => ({ personaId, scopes, requiresApproval: mode.value !== 'yolo' }));
  const saved = await replaceKeyGrants(supabase, data.id as string, grants);
  if (saved) {
    return NextResponse.json({ success: false, error: 'Failed to save API key permissions.' }, { status: 500 });
  }

  return NextResponse.json(
    {
      success: true,
      key: rawKey,
      id: data.id,
      name: data.name,
      keyPrefix: data.key_prefix,
      personaIds: Array.isArray(data.persona_ids) ? data.persona_ids : null,
      personaPermissions: grants,
      approvalMode: isApprovalMode(data.approval_mode) ? data.approval_mode : 'approval',
      createdAt: data.created_at,
    },
    { status: 201 },
  );
}

export const GET = withApiErrorReporting('GET /api/api-keys', getHandler, { getUserId: resolveReportingUserId });
export const POST = withApiErrorReporting('POST /api/api-keys', postHandler, { getUserId: resolveReportingUserId });
