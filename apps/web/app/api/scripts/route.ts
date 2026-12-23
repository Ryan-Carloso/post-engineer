import { NextResponse } from 'next/server';
import { buildLegacyPromptRef } from '@/lib/contracts/prompt-ref';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { checkPromptVersion } from '@/lib/prompt-version-check';
import type { PromptKeyAuth } from '@/lib/prompt-key-access';
import { checkOfficialPromptRef, legacyPromptVersionId } from '@/lib/prompt-ref-check';
import {
  CreateVideoScriptBodySchema,
  ListVideoScriptsQuerySchema,
  VIDEO_SCRIPT_LIST_LIMIT,
  type VideoScript,
} from '@/lib/contracts/video-scripts';
import { VIDEO_SCRIPT_COLUMNS, presentVideoScript } from '@/lib/video-scripts/present';
import { verifySources, type SourceFailureReason } from '@/lib/video-scripts/verify-sources';
import {
  allowsPersona,
  authenticateScriptCaller,
  parseScriptBody,
  scriptInternalError,
  scriptValidationError,
} from '@/lib/video-scripts/request';

const GET_ROUTE = 'GET /api/scripts';
const POST_ROUTE = 'POST /api/scripts';

const SOURCE_FAILURE_MESSAGES: Record<SourceFailureReason, string> = {
  not_public: 'the URL must point to a public https site on port 443',
  unreachable: 'the page could not be reached',
  redirected: 'the URL redirects; send the final URL of the page',
  http_status: 'the page did not answer 200',
  not_text: 'the page is not HTML or plain text',
  too_large: 'the page is larger than the check reads',
  excerpt_not_found: 'the excerpt is not on the page word for word',
};

function personaScopeDenied(route: string): NextResponse {
  return apiErrorResponse(403, 'This API key cannot access the selected persona.', {
    route,
    code: ERROR_CODES.PERSONA_SCOPE_DENIED,
    field: 'personaId',
  });
}

async function getHandler(request: Request): Promise<NextResponse> {
  const authenticated = await authenticateScriptCaller(request, RATE_LIMITS.scriptRead);
  if (!authenticated.ok) return authenticated.response;
  const { caller } = authenticated;
  const query = ListVideoScriptsQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) {
    const issue = query.error.issues[0];
    const field = issue === undefined || issue.path.length === 0 ? 'query' : issue.path.map(String).join('.');
    return scriptValidationError(GET_ROUTE, `${field}: ${issue?.code === 'unrecognized_keys' ? 'unknown parameter' : issue?.message ?? 'invalid'}`, field);
  }
  const { status, personaId } = query.data;
  if (personaId !== undefined && !allowsPersona(caller, personaId)) return personaScopeDenied(GET_ROUTE);

  let select = createSupabaseServiceClient().from('video_scripts').select(VIDEO_SCRIPT_COLUMNS).eq('user_id', caller.userId);
  if (status !== undefined) select = select.eq('status', status);
  if (personaId !== undefined) select = select.eq('persona_id', personaId);
  else if (caller.personaIds !== null) select = select.in('persona_id', caller.personaIds);
  const { data, error } = await select
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .limit(VIDEO_SCRIPT_LIST_LIMIT + 1);
  if (error !== null) return scriptInternalError(GET_ROUTE, error);

  const rows = data ?? [];
  const scripts: VideoScript[] = [];
  for (const row of rows.slice(0, VIDEO_SCRIPT_LIST_LIMIT)) {
    const script = presentVideoScript(row);
    if (script === null) {
      logger.error('[api/scripts] skipped an unreadable script row', new Error('unreadable video_scripts row'));
      continue;
    }
    scripts.push(script);
  }
  return NextResponse.json({ success: true, scripts, truncated: rows.length > VIDEO_SCRIPT_LIST_LIMIT });
}

async function promptAttributionError(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  caller: { userId: string; keyAuth: PromptKeyAuth },
  input: { promptVersionId?: string; promptRef?: string },
): Promise<NextResponse | null> {
  if (input.promptVersionId !== undefined && input.promptRef !== undefined) {
    return apiErrorResponse(400, 'Pass promptVersionId or promptRef, not both.', {
      route: POST_ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'promptRef',
    });
  }
  if (input.promptRef !== undefined) {
    const problem = checkOfficialPromptRef(input.promptRef);
    if (problem !== null) {
      return apiErrorResponse(400, problem.message, {
        route: POST_ROUTE,
        code: ERROR_CODES.VALIDATION_FAILED,
        field: 'promptRef',
      });
    }
  }
  const versionId = input.promptVersionId ?? legacyPromptVersionId(input.promptRef) ?? undefined;
  if (versionId === undefined) return null;
  const field = input.promptVersionId === undefined ? 'promptRef' : 'promptVersionId';
  const version = await checkPromptVersion(supabase, {
    versionId,
    userId: caller.userId,
    auth: caller.keyAuth,
  });
  if (version === 'error') {
    return apiErrorResponse(500, 'Failed to process the script.', { route: POST_ROUTE, code: ERROR_CODES.INTERNAL_ERROR });
  }
  if (version === 'not_found') {
    return apiErrorResponse(404, `Unknown ${field}: pass the versionId returned with a prompt you can read.`, {
      route: POST_ROUTE,
      code: ERROR_CODES.PROMPT_NOT_FOUND,
      field,
    });
  }
  return null;
}

async function postHandler(request: Request): Promise<NextResponse> {
  const authenticated = await authenticateScriptCaller(request, RATE_LIMITS.scriptWrite);
  if (!authenticated.ok) return authenticated.response;
  const { caller } = authenticated;
  const body = await parseScriptBody(request, CreateVideoScriptBodySchema, POST_ROUTE);
  if (!body.ok) return body.response;
  const input = body.value;
  if (!allowsPersona(caller, input.personaId)) return personaScopeDenied(POST_ROUTE);

  const supabase = createSupabaseServiceClient();
  const { data: persona, error: personaError } = await supabase
    .from('personas')
    .select('id')
    .eq('id', input.personaId)
    .eq('user_id', caller.userId)
    .maybeSingle();
  if (personaError !== null) return scriptInternalError(POST_ROUTE, personaError);
  if (persona === null) {
    return apiErrorResponse(404, 'Persona not found.', { route: POST_ROUTE, code: ERROR_CODES.PERSONA_NOT_FOUND, field: 'personaId' });
  }

  const promptFailure = await promptAttributionError(supabase, caller, input);
  if (promptFailure !== null) return promptFailure;

  const sourcesCheck = await verifySources(input.sources);
  if (!sourcesCheck.ok) {
    const field = `sources.${sourcesCheck.index}`;
    logger.warn('[api/scripts] a script source failed verification', { field, reason: sourcesCheck.reason });
    return apiErrorResponse(400, `${field}: ${SOURCE_FAILURE_MESSAGES[sourcesCheck.reason]}.`, {
      route: POST_ROUTE,
      code: ERROR_CODES.SCRIPT_SOURCE_UNVERIFIED,
      field,
    });
  }

  const { data, error } = await supabase
    .from('video_scripts')
    .insert({
      user_id: caller.userId,
      persona_id: input.personaId,
      prompt_version_id: input.promptVersionId ?? null,
      prompt_ref: input.promptRef ?? (input.promptVersionId === undefined ? null : buildLegacyPromptRef(input.promptVersionId)),
      title: input.title,
      hook: input.hook,
      body: input.body,
      scene: input.scene,
      sources: input.sources,
      sources_verified_at: new Date().toISOString(),
    })
    .select(VIDEO_SCRIPT_COLUMNS)
    .single();
  if (error !== null) return scriptInternalError(POST_ROUTE, error);
  const script = presentVideoScript(data);
  if (script === null) return scriptInternalError(POST_ROUTE, new Error('insert returned an unreadable video_scripts row'));
  return NextResponse.json({ success: true, script }, { status: 201 });
}

export const GET = withApiErrorReporting(GET_ROUTE, getHandler, { getUserId: resolveReportingUserId });
export const POST = withApiErrorReporting(POST_ROUTE, postHandler, { getUserId: resolveReportingUserId });
