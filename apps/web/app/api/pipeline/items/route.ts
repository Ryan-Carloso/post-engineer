import { NextResponse } from 'next/server';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import {
  NODE_ID,
  PIPELINE_BODY_MAX_BYTES,
  PipelinePayloadSchema,
  type PipelinePayload,
} from '@/lib/contracts/persona-pipeline';
import { parsePipelineTarget, pipelineCaller, readJsonObject, requirePersona, unknownField } from '@/lib/persona-pipeline-request';
import { requireSupabaseSession } from '@/lib/request-auth';
import { listGateItemsForOwner, listItemsForOwner } from '@/lib/pipeline-items-list';
import { isPipelineItemStatus } from '@/lib/pipeline-item-view';
import { isUuid } from '@/lib/schedule-slot-id';
import { enqueueItem } from '@/lib/persona-pipeline-store';

const ROUTE = 'POST /api/pipeline/items';
const GET_ROUTE = 'GET /api/pipeline/items';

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

function queryValue(url: URL, key: string): string | null {
  const value = url.searchParams.get(key);
  return value === null || value === '' ? null : value;
}

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession();
  if (authError || !auth) {
    return authError ?? apiErrorResponse(401, 'Authentication required.', { route: GET_ROUTE });
  }
  const limited = await applyRateLimit(request, RATE_LIMITS.pipelineList, auth.userId);
  if (limited) return limited;
  const url = new URL(request.url);
  const gate = queryValue(url, 'gate');
  if (gate !== null && gate !== '1') {
    return apiErrorResponse(400, 'gate takes the value 1.', {
      route: GET_ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'gate',
    });
  }
  const rawLimit = queryValue(url, 'limit');
  const limit = rawLimit === null ? 50 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return apiErrorResponse(400, 'limit must be an integer from 1 to 100.', {
      route: GET_ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'limit',
    });
  }
  const allowed = gate === null ? ['personaId', 'status', 'nodeId', 'limit'] : ['gate', 'limit'];
  const extra = [...url.searchParams.keys()].find((key) => !allowed.includes(key));
  if (extra !== undefined) {
    return apiErrorResponse(400, 'query: unknown field', {
      route: GET_ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: extra,
    });
  }
  if (gate === '1') return listGateItemsForOwner(auth.userId, limit, GET_ROUTE);
  const personaId = queryValue(url, 'personaId');
  if (personaId === null || !isUuid(personaId)) {
    return apiErrorResponse(400, 'personaId must be the id of a persona.', {
      route: GET_ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'personaId',
    });
  }
  const status = queryValue(url, 'status');
  if (status !== null && !isPipelineItemStatus(status)) {
    return apiErrorResponse(400, 'status must be one of the pipeline item statuses.', {
      route: GET_ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'status',
    });
  }
  const nodeId = queryValue(url, 'nodeId');
  if (nodeId !== null && !NODE_ID.test(nodeId)) {
    return apiErrorResponse(400, 'nodeId must be the id of a pipeline node.', {
      route: GET_ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'nodeId',
    });
  }
  return listItemsForOwner(auth.userId, { personaId, status, nodeId, limit }, GET_ROUTE);
}

const getReportingOptions = { getUserId: resolveReportingUserId, reportSuccess: false };

export const GET = withApiErrorReporting(GET_ROUTE, getHandler, getReportingOptions);
export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
