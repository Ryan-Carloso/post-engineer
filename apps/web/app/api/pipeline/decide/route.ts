import { NextResponse } from 'next/server';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { PIPELINE_GRAPH_MAX_BYTES, PipelineRejectCommentSchema } from '@/lib/contracts/persona-pipeline';
import { pipelineCaller, readJsonObject, requireItemId, unknownField } from '@/lib/persona-pipeline-request';
import { decideItem } from '@/lib/persona-pipeline-store';

const ROUTE = 'POST /api/pipeline/decide';

async function postHandler(request: Request): Promise<NextResponse> {
  const caller = await pipelineCaller(request, ROUTE);
  if (caller instanceof NextResponse) return caller;
  const limited = await applyRateLimit(request, RATE_LIMITS.pipelineWrite, caller.userId);
  if (limited) return limited;
  const body = await readJsonObject(request, ROUTE, PIPELINE_GRAPH_MAX_BYTES);
  if (body instanceof NextResponse) return body;
  const extra = unknownField(body, ['itemId', 'decision', 'comment'], ROUTE);
  if (extra !== null) return extra;
  const itemId = requireItemId(body.itemId, ROUTE);
  if (itemId instanceof NextResponse) return itemId;
  if (body.decision !== 'approve' && body.decision !== 'reject') {
    return apiErrorResponse(400, 'decision must be approve or reject.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'decision',
    });
  }
  let comment: string | null = null;
  if (body.comment !== undefined) {
    const parsed = PipelineRejectCommentSchema.safeParse(body.comment);
    if (!parsed.success) {
      return apiErrorResponse(400, 'comment must be plain text up to 1000 characters.', {
        route: ROUTE,
        code: ERROR_CODES.VALIDATION_FAILED,
        field: 'comment',
      });
    }
    comment = parsed.data;
  }
  return decideItem(caller, itemId, body.decision, comment, new Date().toISOString(), ROUTE);
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
