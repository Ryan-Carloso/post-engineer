import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ReviewVideoScriptBodySchema } from '@/lib/contracts/video-scripts';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { presentVideoScript } from '@/lib/video-scripts/present';
import {
  authenticateScriptCaller,
  parseScriptBody,
  readOwnedScript,
  scriptIdParam,
  scriptInternalError,
  scriptNotFound,
  scriptStateConflict,
} from '@/lib/video-scripts/request';

const ROUTE = 'POST /api/scripts/[id]/review';

function hasVerifiedSources(row: Record<string, unknown>): boolean {
  return Array.isArray(row.sources) && row.sources.length > 0 && typeof row.sources_verified_at === 'string';
}

async function postHandler(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const authenticated = await authenticateScriptCaller(request, RATE_LIMITS.scriptWrite);
  if (!authenticated.ok) return authenticated.response;
  const { caller } = authenticated;
  const body = await parseScriptBody(request, ReviewVideoScriptBodySchema, ROUTE);
  if (!body.ok) return body.response;
  const { id } = await context.params;
  const supabase = createSupabaseServiceClient();
  const scriptId = scriptIdParam(id);
  const lookup = await readOwnedScript(supabase, caller, scriptId, false);
  if (lookup.kind === 'error') return scriptInternalError(ROUTE, lookup.cause);
  if (lookup.kind === 'missing') return scriptNotFound(ROUTE);
  if (body.value.decision === 'approve' && !caller.canApprove) {
    return apiErrorResponse(403, 'Only the owner approves scripts: approve it on the site, or use an API key in yolo mode.', {
      route: ROUTE,
      code: ERROR_CODES.SCRIPT_APPROVAL_OWNER_ONLY,
      field: 'decision',
    });
  }
  if (body.value.decision === 'approve' && !hasVerifiedSources(lookup.row)) {
    return apiErrorResponse(409, 'This script has no verified sources, so it cannot be approved.', {
      route: ROUTE,
      code: ERROR_CODES.SCRIPT_SOURCES_MISSING,
      field: 'id',
    });
  }

  const { data, error } = await supabase.rpc('review_video_script', {
    p_user_id: caller.userId,
    p_script_id: scriptId,
    p_decision: body.value.decision,
    p_note: body.value.note ?? null,
  });
  if (error !== null) return scriptInternalError(ROUTE, error);
  const reviewed: unknown = Array.isArray(data) ? data[0] : undefined;
  if (reviewed === undefined) return scriptStateConflict(ROUTE, lookup.row.status);
  const script = presentVideoScript(reviewed);
  if (script === null) return scriptInternalError(ROUTE, new Error('review_video_script returned an unreadable row'));
  return NextResponse.json({ success: true, script });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
