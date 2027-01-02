import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { VIDEO_SCRIPT_IN_PRODUCTION } from '@/lib/contracts/video-script-lifecycle';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { VIDEO_SCRIPT_STATUSES } from '@/lib/contracts/video-scripts';
import { presentVideoScriptDetail } from '@/lib/video-scripts/present';
import {
  authenticateScriptCaller,
  readOwnedScript,
  scriptIdParam,
  scriptInternalError,
  scriptNotFound,
  scriptStateConflict,
} from '@/lib/video-scripts/request';

const ROUTE = 'GET /api/scripts/[id]';
const DELETE_ROUTE = 'DELETE /api/scripts/[id]';

async function getHandler(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const authenticated = await authenticateScriptCaller(request, RATE_LIMITS.scriptRead);
  if (!authenticated.ok) return authenticated.response;
  const { caller } = authenticated;
  const { id } = await context.params;
  const lookup = await readOwnedScript(createSupabaseServiceClient(), caller, scriptIdParam(id), true);
  if (lookup.kind === 'error') return scriptInternalError(ROUTE, lookup.cause);
  if (lookup.kind === 'missing') return scriptNotFound(ROUTE);
  const script = presentVideoScriptDetail(lookup.row);
  if (script === null) return scriptInternalError(ROUTE, new Error('unreadable video_scripts row'));
  return NextResponse.json({ success: true, script });
}

async function deleteHandler(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const authenticated = await authenticateScriptCaller(request, RATE_LIMITS.scriptWrite);
  if (!authenticated.ok) return authenticated.response;
  const { caller } = authenticated;
  const { id } = await context.params;
  const scriptId = scriptIdParam(id);
  const supabase = createSupabaseServiceClient();
  const lookup = await readOwnedScript(supabase, caller, scriptId, false);
  if (lookup.kind === 'error') return scriptInternalError(DELETE_ROUTE, lookup.cause);
  if (lookup.kind === 'missing') return scriptNotFound(DELETE_ROUTE);
  const status = VIDEO_SCRIPT_STATUSES.find((known) => known === lookup.row.status);
  if (status === undefined || status === VIDEO_SCRIPT_IN_PRODUCTION) return scriptStateConflict(DELETE_ROUTE, lookup.row.status);

  const { data: posts, error: postsError } = await supabase.from('scheduled_posts').select('id').eq('script_id', scriptId).limit(1);
  if (postsError !== null) return scriptInternalError(DELETE_ROUTE, postsError);
  if (posts.length > 0) {
    return apiErrorResponse(409, errorMessage(ERROR_CODES.SCRIPT_IN_USE), {
      route: DELETE_ROUTE,
      code: ERROR_CODES.SCRIPT_IN_USE,
      field: 'id',
    });
  }

  const { data: deleted, error } = await supabase
    .from('video_scripts')
    .delete()
    .eq('id', scriptId)
    .eq('user_id', caller.userId)
    .eq('status', status)
    .select('id');
  if (error !== null) return scriptInternalError(DELETE_ROUTE, error);
  if (deleted.length === 0) {
    const current = await readOwnedScript(supabase, caller, scriptId, false);
    if (current.kind === 'error') return scriptInternalError(DELETE_ROUTE, current.cause);
    return current.kind === 'missing' ? scriptNotFound(DELETE_ROUTE) : scriptStateConflict(DELETE_ROUTE, current.row.status);
  }
  return NextResponse.json({ success: true });
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
export const DELETE = withApiErrorReporting(DELETE_ROUTE, deleteHandler, { getUserId: resolveReportingUserId });
