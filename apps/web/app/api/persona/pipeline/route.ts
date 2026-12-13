import { NextResponse } from 'next/server';
import { applyRateLimit, CALLER_RATE_LIMITS, RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { parsePersonaIdQuery } from '@/lib/contracts/personas';
import { PIPELINE_GRAPH_MAX_BYTES, parsePersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';
import {
  parsePipelineTarget,
  pipelineSlugFromQuery,
  pipelineCaller,
  readJsonObject,
  requirePersona,
  unknownField,
} from '@/lib/persona-pipeline-request';
import { readPipeline, savePipeline } from '@/lib/persona-pipeline-store';

const GET_ROUTE = 'GET /api/persona/pipeline';
const PUT_ROUTE = 'PUT /api/persona/pipeline';

async function getHandler(request: Request): Promise<NextResponse> {
  const caller = await pipelineCaller(request, GET_ROUTE);
  if (caller instanceof NextResponse) return caller;
  const limited = await applyRateLimit(
    request,
    profileForCaller({ isApiKey: caller.machine }, CALLER_RATE_LIMITS.personaPipeline),
    caller.userId,
  );
  if (limited) return limited;
  const query = parsePersonaIdQuery(request.url);
  if (!query.ok) {
    return apiErrorResponse(400, query.error, { route: GET_ROUTE, code: ERROR_CODES.VALIDATION_FAILED, field: 'personaId' });
  }
  const personaId = requirePersona(caller, query.query.personaId, GET_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  const slug = pipelineSlugFromQuery(request.url);
  if (slug === undefined) {
    return apiErrorResponse(400, 'pipeline must be a short slug.', {
      route: GET_ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'pipeline',
    });
  }
  const target = parsePipelineTarget({ pipeline: slug === null ? undefined : slug }, GET_ROUTE);
  if (target instanceof NextResponse) return target;
  return readPipeline(caller, personaId, target, GET_ROUTE);
}

async function putHandler(request: Request): Promise<NextResponse> {
  const caller = await pipelineCaller(request, PUT_ROUTE);
  if (caller instanceof NextResponse) return caller;
  const limited = await applyRateLimit(request, RATE_LIMITS.pipelineWrite, caller.userId);
  if (limited) return limited;
  const body = await readJsonObject(request, PUT_ROUTE, PIPELINE_GRAPH_MAX_BYTES + 512);
  if (body instanceof NextResponse) return body;
  const extra = unknownField(body, ['personaId', 'pipeline', 'name', 'isDefault', 'nodes', 'edges'], PUT_ROUTE);
  if (extra !== null) return extra;
  const personaId = requirePersona(caller, body.personaId, PUT_ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  const target = parsePipelineTarget(body, PUT_ROUTE);
  if (target instanceof NextResponse) return target;
  const parsed = parsePersonaPipelineGraph({ nodes: body.nodes, edges: body.edges });
  if (!parsed.ok) {
    return apiErrorResponse(400, parsed.error, { route: PUT_ROUTE, code: ERROR_CODES.VALIDATION_FAILED, field: 'graph' });
  }
  return savePipeline(caller, personaId, target, parsed.value, PUT_ROUTE);
}

export const GET = withApiErrorReporting(GET_ROUTE, getHandler, { getUserId: resolveReportingUserId });
export const PUT = withApiErrorReporting(PUT_ROUTE, putHandler, { getUserId: resolveReportingUserId });
