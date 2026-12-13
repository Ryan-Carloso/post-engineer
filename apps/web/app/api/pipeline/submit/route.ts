import { NextResponse } from 'next/server';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import {
  PIPELINE_BODY_MAX_BYTES,
  PipelinePayloadListSchema,
  type PipelinePayload,
} from '@/lib/contracts/persona-pipeline';
import { pipelineCaller, readJsonObject, requireClaimToken, requireItemId, unknownField } from '@/lib/persona-pipeline-request';
import { submitItems } from '@/lib/persona-pipeline-store';

const ROUTE = 'POST /api/pipeline/submit';

function itemList(body: Record<string, unknown>): PipelinePayload[] | NextResponse {
  if (body.items !== undefined && body.text !== undefined) {
    return apiErrorResponse(400, 'send items or text, not both.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'text',
    });
  }
  const raw = body.items ?? (body.text === undefined ? undefined : [{ text: body.text }]);
  const items = PipelinePayloadListSchema.safeParse(raw);
  if (items.success) return items.data;
  return apiErrorResponse(400, 'items must carry 1-10 payloads of text, links or media.', {
    route: ROUTE,
    code: ERROR_CODES.VALIDATION_FAILED,
    field: 'items',
  });
}

async function postHandler(request: Request): Promise<NextResponse> {
  const caller = await pipelineCaller(request, ROUTE);
  if (caller instanceof NextResponse) return caller;
  const limited = await applyRateLimit(request, RATE_LIMITS.pipelineWrite, caller.userId);
  if (limited) return limited;
  const body = await readJsonObject(request, ROUTE, PIPELINE_BODY_MAX_BYTES);
  if (body instanceof NextResponse) return body;
  const extra = unknownField(body, ['itemId', 'claimToken', 'items', 'text'], ROUTE);
  if (extra !== null) return extra;
  const itemId = requireItemId(body.itemId, ROUTE);
  if (itemId instanceof NextResponse) return itemId;
  const claimToken = requireClaimToken(body.claimToken, ROUTE);
  if (claimToken instanceof NextResponse) return claimToken;
  const items = itemList(body);
  if (items instanceof NextResponse) return items;
  return submitItems(caller, itemId, claimToken, items, new Date().toISOString(), ROUTE);
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
