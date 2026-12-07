import { NextResponse } from 'next/server';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { PIPELINE_GRAPH_MAX_BYTES, PipelineOutputSchema } from '@/lib/contracts/persona-pipeline';
import { pipelineCaller, readJsonObject, requireItemId, unknownField } from '@/lib/persona-pipeline-request';
import { submitItem } from '@/lib/persona-pipeline-store';

const ROUTE = 'POST /api/pipeline/submit';

async function postHandler(request: Request): Promise<NextResponse> {
  const caller = await pipelineCaller(request, ROUTE);
  if (caller instanceof NextResponse) return caller;
  const limited = await applyRateLimit(request, RATE_LIMITS.pipelineWrite, caller.userId);
  if (limited) return limited;
  const body = await readJsonObject(request, ROUTE, PIPELINE_GRAPH_MAX_BYTES);
  if (body instanceof NextResponse) return body;
  const extra = unknownField(body, ['itemId', 'text'], ROUTE);
  if (extra !== null) return extra;
  const itemId = requireItemId(body.itemId, ROUTE);
  if (itemId instanceof NextResponse) return itemId;
  const text = PipelineOutputSchema.safeParse({ text: body.text });
  if (!text.success) {
    return apiErrorResponse(400, 'text is required and must be plain text.', { route: ROUTE, code: ERROR_CODES.VALIDATION_FAILED, field: 'text' });
  }
  return submitItem(caller, itemId, text.data, new Date().toISOString(), ROUTE);
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
