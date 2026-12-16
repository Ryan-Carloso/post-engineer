import { NextResponse } from 'next/server';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { requireSupabaseSession } from '@/lib/request-auth';
import { PIPELINE_GRAPH_MAX_BYTES, PipelineRejectCommentSchema } from '@/lib/contracts/persona-pipeline';
import { decideForOwner } from '@/lib/pipeline-decide';
import { requireNodeId } from '@/lib/persona-pipeline-request';

const ROUTE = 'POST /api/pipeline/decide';
const ITEM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function readBody(request: Request): Promise<Record<string, unknown> | NextResponse> {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > PIPELINE_GRAPH_MAX_BYTES) {
    return apiErrorResponse(413, 'body is too large.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'body',
    });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return apiErrorResponse(400, 'body must be valid JSON.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'body',
    });
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return apiErrorResponse(400, 'body must be a JSON object.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'body',
    });
  }
  const body = parsed as Record<string, unknown>;
  const extra = Object.keys(body).find((key) => !['itemId', 'nodeId', 'decision', 'comment'].includes(key));
  if (extra !== undefined) {
    return apiErrorResponse(400, 'body: unknown field', { route: ROUTE, code: ERROR_CODES.VALIDATION_FAILED, field: extra });
  }
  return body;
}

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession();
  if (authError || !auth) {
    return authError ?? apiErrorResponse(401, 'Authentication required.', { route: ROUTE });
  }
  const limited = await applyRateLimit(request, RATE_LIMITS.pipelineWrite, auth.userId);
  if (limited) return limited;
  const body = await readBody(request);
  if (body instanceof NextResponse) return body;
  if (typeof body.itemId !== 'string' || !ITEM_ID.test(body.itemId)) {
    return apiErrorResponse(400, 'itemId must be the id of a pipeline item.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'itemId',
    });
  }
  const nodeId = requireNodeId(body.nodeId, ROUTE);
  if (nodeId instanceof NextResponse) return nodeId;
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
  if (body.decision === 'reject' && comment === null) {
    return apiErrorResponse(400, 'comment is required when rejecting at a gate.', {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'comment',
    });
  }
  return decideForOwner(auth.userId, body.itemId, body.decision, nodeId, comment, new Date().toISOString(), ROUTE);
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
