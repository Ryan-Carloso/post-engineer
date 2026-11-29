import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ReviewVideoScriptBodySchema } from '@/lib/contracts/video-scripts';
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
