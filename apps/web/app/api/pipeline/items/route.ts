import { NextResponse } from 'next/server';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import {
  PIPELINE_BODY_MAX_BYTES,
  PipelinePayloadSchema,
  type PipelinePayload,
} from '@/lib/contracts/persona-pipeline';
import { parsePipelineTarget, pipelineCaller, readJsonObject, requirePersona, unknownField } from '@/lib/persona-pipeline-request';
import { enqueueItem } from '@/lib/persona-pipeline-store';

const ROUTE = 'POST /api/pipeline/items';

function itemPayload(body: Record<string, unknown>): PipelinePayload | null | NextResponse {
  if (body.item !== undefined && body.text !== undefined) {
    return apiErrorResponse(400, 'send item or text, not both.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'text',
    });
  }
  if (body.item === undefined && body.text === undefined) return null;
  const item = PipelinePayloadSchema.safeParse(body.item ?? { text: body.text });
  if (item.success) return item.data;
  return apiErrorResponse(400, 'item needs text, a link or media.', {
    route: ROUTE,
    code: ERROR_CODES.VALIDATION_FAILED,
    field: 'item',
  });
}

async function postHandler(request: Request): Promise<NextResponse> {
  const caller = await pipelineCaller(request, ROUTE);
  if (caller instanceof NextResponse) return caller;
  const limited = await applyRateLimit(request, RATE_LIMITS.pipelineWrite, caller.userId);
  if (limited) return limited;
  const body = await readJsonObject(request, ROUTE, PIPELINE_BODY_MAX_BYTES);
  if (body instanceof NextResponse) return body;
  const extra = unknownField(body, ['personaId', 'pipeline', 'item', 'text'], ROUTE);
  if (extra !== null) return extra;
  const personaId = requirePersona(caller, body.personaId, ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  const target = parsePipelineTarget(body, ROUTE);
  if (target instanceof NextResponse) return target;
  const payload = itemPayload(body);
  if (payload instanceof NextResponse) return payload;
  return enqueueItem(caller, personaId, target.slug, payload, ROUTE);
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
