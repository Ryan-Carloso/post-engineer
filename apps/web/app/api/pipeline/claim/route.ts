import { NextResponse } from 'next/server';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { PIPELINE_GRAPH_MAX_BYTES } from '@/lib/contracts/persona-pipeline';
import {
  parsePipelineTarget,
  pipelineCaller,
  readJsonObject,
  requireNodeId,
  requirePersona,
  unknownField,
} from '@/lib/persona-pipeline-request';
import { claimItem } from '@/lib/persona-pipeline-store';

const ROUTE = 'POST /api/pipeline/claim';

async function postHandler(request: Request): Promise<NextResponse> {
  const caller = await pipelineCaller(request, ROUTE);
  if (caller instanceof NextResponse) return caller;
  const limited = await applyRateLimit(request, RATE_LIMITS.pipelineWrite, caller.userId);
  if (limited) return limited;
  const body = await readJsonObject(request, ROUTE, PIPELINE_GRAPH_MAX_BYTES);
  if (body instanceof NextResponse) return body;
  const extra = unknownField(body, ['personaId', 'nodeId', 'pipeline'], ROUTE);
  if (extra !== null) return extra;
  const personaId = requirePersona(caller, body.personaId, ROUTE);
  if (personaId instanceof NextResponse) return personaId;
  const nodeId = requireNodeId(body.nodeId, ROUTE);
  if (nodeId instanceof NextResponse) return nodeId;
  const target = parsePipelineTarget(body, ROUTE);
  if (target instanceof NextResponse) return target;
  return claimItem(caller, personaId, target.slug, nodeId, new Date().toISOString(), ROUTE);
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
