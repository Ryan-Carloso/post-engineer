import { NextResponse } from 'next/server';
import type { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requireSupabaseSession } from '@/lib/request-auth';
import { isScopedApiKey } from '@/lib/api-keys';
import type { PromptKeyAuth } from '@/lib/prompt-key-access';
import { applyRateLimit, profileForCaller, type CallerRateLimitProfiles, type RateLimitProfile } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { readBoundedText } from '@/lib/oauth/dcr-limits';
import { UUID } from '@/lib/contracts/metrics';
import { SCENE_MAX_BYTES } from '@/lib/contracts/persona-identity-card';
import { VIDEO_SCRIPT_BODY_MAX } from '@/lib/contracts/video-scripts';
import { VIDEO_SCRIPT_COLUMNS, VIDEO_SCRIPT_DETAIL_COLUMNS, recordOf } from './present';
import { videoScriptReachableFrom } from '@/lib/contracts/video-script-lifecycle';

const SCRIPT_BODY_MAX_BYTES = VIDEO_SCRIPT_BODY_MAX * 4 + SCENE_MAX_BYTES + 4096;

export interface ScriptCaller {
  userId: string;
  personaIds: string[] | null;
  scoped: boolean;
  canApprove: boolean;
  keyAuth: PromptKeyAuth;
}

function isCallerProfiles(profile: RateLimitProfile | CallerRateLimitProfiles): profile is CallerRateLimitProfiles {
  return 'browser' in profile;
}

export async function authenticateScriptCaller(
  request: Request,
  profile: RateLimitProfile | CallerRateLimitProfiles,
): Promise<{ ok: true; caller: ScriptCaller } | { ok: false; response: NextResponse }> {
  const { auth, error } = await requireSupabaseSession(request);
  if (error !== null) return { ok: false, response: error };
  const limited = await applyRateLimit(request, isCallerProfiles(profile) ? profileForCaller(auth, profile) : profile, auth.userId);
  if (limited) return { ok: false, response: limited };
  const scoped = isScopedApiKey(auth);
  const browserSession = auth.isApiKey !== true && auth.isOAuth !== true;
  const yoloKey = auth.isApiKey === true && auth.approvalMode === 'yolo';
  return {
    ok: true,
    caller: {
      userId: auth.userId,
      personaIds: scoped ? auth.personaIds.filter((id) => UUID.test(id)) : null,
      scoped,
      canApprove: browserSession || yoloKey,
      keyAuth: { isApiKey: auth.isApiKey, keyId: auth.keyId, personaIds: auth.personaIds },
    },
  };
}

export function allowsPersona(caller: ScriptCaller, personaId: string): boolean {
  return caller.personaIds === null || caller.personaIds.includes(personaId);
}

export function scriptValidationError(route: string, message: string, field: string): NextResponse {
  return apiErrorResponse(400, message, { route, code: ERROR_CODES.VALIDATION_FAILED, field });
}

export function scriptNotFound(route: string): NextResponse {
  return apiErrorResponse(404, 'Script not found.', { route, code: ERROR_CODES.SCRIPT_NOT_FOUND, field: 'id' });
}

export function scriptInternalError(route: string, cause: unknown): NextResponse {
  return apiErrorResponse(500, 'Failed to process the script.', { route, code: ERROR_CODES.INTERNAL_ERROR, cause });
}

export async function parseScriptBody<T>(
  request: Request,
  schema: z.ZodType<T>,
  route: string,
): Promise<{ ok: true; value: T } | { ok: false; response: NextResponse }> {
  const text = await readBoundedText(request, SCRIPT_BODY_MAX_BYTES);
  if (!text.ok) {
    return { ok: false, response: scriptValidationError(route, `body: at most ${SCRIPT_BODY_MAX_BYTES} bytes`, 'body') };
  }
  let json: unknown = {};
  if (text.text.trim().length > 0) {
    try {
      json = JSON.parse(text.text);
    } catch {
      return { ok: false, response: scriptValidationError(route, 'Request body must be valid JSON.', 'body') };
    }
  }
  const parsed = schema.safeParse(json);
  if (parsed.success) return { ok: true, value: parsed.data };
  const issue = parsed.error.issues[0];
  const field = issue === undefined || issue.path.length === 0 ? 'body' : issue.path.map(String).join('.');
  const message = issue === undefined ? 'invalid' : issue.code === 'unrecognized_keys' ? 'unknown field' : issue.message;
  return { ok: false, response: scriptValidationError(route, `${field}: ${message}`, field) };
}

export type OwnedScriptLookup = { kind: 'found'; row: Record<string, unknown> } | { kind: 'missing' } | { kind: 'error'; cause: unknown };

export async function readOwnedScript(
  supabase: SupabaseClient,
  caller: ScriptCaller,
  id: string,
  detail: boolean,
): Promise<OwnedScriptLookup> {
  if (!UUID.test(id)) return { kind: 'missing' };
  const { data, error } = await supabase
    .from('video_scripts')
    .select(detail ? VIDEO_SCRIPT_DETAIL_COLUMNS : VIDEO_SCRIPT_COLUMNS)
    .eq('id', id)
    .eq('user_id', caller.userId)
    .maybeSingle();
  if (error !== null) return { kind: 'error', cause: error };
  const row = recordOf(data);
  if (row === null) return { kind: 'missing' };
  if (typeof row.persona_id !== 'string' || !allowsPersona(caller, row.persona_id)) return { kind: 'missing' };
  return { kind: 'found', row };
}

export function scriptIdParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return '';
  }
}

export function scriptStateConflict(route: string, status: unknown): NextResponse {
  const current = typeof status === 'string' ? status : 'unknown';
  return apiErrorResponse(409, `The script is ${current}, so this change is not allowed.`, {
    route,
    code: ERROR_CODES.SCRIPT_STATE_CONFLICT,
    field: 'id',
    extra: { status: current, canTransitionTo: videoScriptReachableFrom(status) },
  });
}
