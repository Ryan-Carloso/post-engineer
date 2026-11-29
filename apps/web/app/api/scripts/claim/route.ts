import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ClaimVideoScriptBodySchema } from '@/lib/contracts/video-scripts';
import { presentVideoScriptDetail } from '@/lib/video-scripts/present';
import { allowsPersona, authenticateScriptCaller, parseScriptBody, scriptInternalError } from '@/lib/video-scripts/request';

const ROUTE = 'POST /api/scripts/claim';

async function postHandler(request: Request): Promise<NextResponse> {
  const authenticated = await authenticateScriptCaller(request, RATE_LIMITS.scriptWrite);
  if (!authenticated.ok) return authenticated.response;
  const { caller } = authenticated;
  const body = await parseScriptBody(request, ClaimVideoScriptBodySchema, ROUTE);
  if (!body.ok) return body.response;
  const { personaId } = body.value;
  if (personaId !== undefined && !allowsPersona(caller, personaId)) {
    return apiErrorResponse(403, 'This API key cannot access the selected persona.', {
      route: ROUTE,
      code: ERROR_CODES.PERSONA_SCOPE_DENIED,
      field: 'personaId',
    });
  }

  const { data, error } = await createSupabaseServiceClient().rpc('claim_next_video_script', {
    p_user_id: caller.userId,
    p_persona_ids: personaId !== undefined ? [personaId] : caller.personaIds,
  });
  if (error !== null) return scriptInternalError(ROUTE, error);
  const claimed: unknown = Array.isArray(data) ? data[0] : undefined;
  if (claimed === undefined) return NextResponse.json({ success: true, script: null });
  const script = presentVideoScriptDetail(claimed);
  if (script === null) return scriptInternalError(ROUTE, new Error('claim_next_video_script returned an unreadable row'));
  return NextResponse.json({ success: true, script });
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
