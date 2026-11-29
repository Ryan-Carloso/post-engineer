import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { CALLER_RATE_LIMITS } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { presentVideoScriptDetail } from '@/lib/video-scripts/present';
import { authenticateScriptCaller, readOwnedScript, scriptIdParam, scriptInternalError, scriptNotFound } from '@/lib/video-scripts/request';

const ROUTE = 'GET /api/scripts/[id]';

async function getHandler(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const authenticated = await authenticateScriptCaller(request, CALLER_RATE_LIMITS.scriptRead);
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

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
