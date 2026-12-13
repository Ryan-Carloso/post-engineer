import { NextResponse } from 'next/server';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { PIPELINE_GRAPH_MAX_BYTES, PipelineRejectCommentSchema } from '@/lib/contracts/persona-pipeline';
import { pipelineCaller, readJsonObject, requireClaimToken, requireItemId, unknownField } from '@/lib/persona-pipeline-request';
import { rejectItem } from '@/lib/persona-pipeline-store';

const ROUTE = 'POST /api/pipeline/reject';

async function postHandler(request: Request): Promise<NextResponse> {
  const caller = await pipelineCaller(request, ROUTE);
  if (caller instanceof NextResponse) return caller;
  const limited = await applyRateLimit(request, RATE_LIMITS.pipelineWrite, caller.userId);
  if (limited) return limited;
  const body = await readJsonObject(request, ROUTE, PIPELINE_GRAPH_MAX_BYTES);
  if (body instanceof NextResponse) return body;
  const extra = unknownField(body, ['itemId', 'claimToken', 'comment'], ROUTE);
  if (extra !== null) return extra;
  const itemId = requireItemId(body.itemId, ROUTE);
  if (itemId instanceof NextResponse) return itemId;
  const claimToken = requireClaimToken(body.claimToken, ROUTE);
  if (claimToken instanceof NextResponse) return claimToken;
  const comment = PipelineRejectCommentSchema.safeParse(body.comment);
  if (!comment.success) {
    return apiErrorResponse(400, 'comment is required and must be plain text.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'comment',
    });
  }
  return rejectItem(caller, itemId, claimToken, comment.data, new Date().toISOString(), ROUTE);
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
