import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ReleaseVideoScriptBodySchema } from '@/lib/contracts/video-scripts';
import { VIDEO_SCRIPT_COLUMNS, presentVideoScript } from '@/lib/video-scripts/present';
import { VIDEO_SCRIPT_IN_PRODUCTION } from '@/lib/contracts/video-script-lifecycle';
import {
  authenticateScriptCaller,
  parseScriptBody,
  readOwnedScript,
  scriptIdParam,
  scriptInternalError,
  scriptNotFound,
  scriptStateConflict,
} from '@/lib/video-scripts/request';

const ROUTE = 'POST /api/scripts/[id]/release';

async function postHandler(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const authenticated = await authenticateScriptCaller(request, RATE_LIMITS.scriptWrite);
  if (!authenticated.ok) return authenticated.response;
  const { caller } = authenticated;
  const body = await parseScriptBody(request, ReleaseVideoScriptBodySchema, ROUTE);
  if (!body.ok) return body.response;
  const { id } = await context.params;
  const supabase = createSupabaseServiceClient();
  const scriptId = scriptIdParam(id);
  const lookup = await readOwnedScript(supabase, caller, scriptId, false);
  if (lookup.kind === 'error') return scriptInternalError(ROUTE, lookup.cause);
  if (lookup.kind === 'missing') return scriptNotFound(ROUTE);

  const { note } = body.value;
  const { data, error } = await supabase
    .from('video_scripts')
    .update(
      note === undefined
        ? { status: 'approved', claimed_at: null }
        : { status: 'approved', claimed_at: null, review_note: note },
    )
    .eq('id', scriptId)
    .eq('user_id', caller.userId)
    .eq('status', VIDEO_SCRIPT_IN_PRODUCTION)
    .select(VIDEO_SCRIPT_COLUMNS);
  if (error !== null) return scriptInternalError(ROUTE, error);
  const released: unknown = Array.isArray(data) ? data[0] : undefined;
  if (released === undefined) return scriptStateConflict(ROUTE, lookup.row.status);
  const script = presentVideoScript(released);
  if (script === null) return scriptInternalError(ROUTE, new Error('release returned an unreadable video_scripts row'));
  return NextResponse.json({ success: true, script });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
