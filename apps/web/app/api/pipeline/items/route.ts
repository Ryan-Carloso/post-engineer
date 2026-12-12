import { NextResponse } from 'next/server';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { PIPELINE_GRAPH_MAX_BYTES, PipelinePayloadSchema } from '@/lib/contracts/persona-pipeline';
import { parsePipelineTarget, pipelineCaller, readJsonObject, requirePersona, unknownField } from '@/lib/persona-pipeline-request';
import { enqueueItem } from '@/lib/persona-pipeline-store';

const ROUTE = 'POST /api/pipeline/items';

async function postHandler(request: Request): Promise<NextResponse> {
  const caller = await pipelineCaller(request, ROUTE);
  if (caller instanceof NextResponse) return caller;
  const limited = await applyRateLimit(request, RATE_LIMITS.pipelineWrite, caller.userId);
  if (limited) return limited;
  const body = await readJsonObject(request, ROUTE, PIPELINE_GRAPH_MAX_BYTES);
  if (body instanceof NextResponse) return body;
  const extra = unknownField(body, ['personaId', 'pipeline', 'item'], ROUTE);
  if (extra !== null) return extra;
  const personaId = requirePersona(caller, body.personaId, ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  const target = parsePipelineTarget(body, ROUTE);
  if (target instanceof NextResponse) return target;
  if (body.item === undefined) return enqueueItem(caller, personaId, target.slug, null, ROUTE);
  const item = PipelinePayloadSchema.safeParse(body.item);
  if (!item.success) {
    return apiErrorResponse(400, 'item needs text, a link or media.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'item',
    });
  }
  return enqueueItem(caller, personaId, target.slug, item.data, ROUTE);
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
