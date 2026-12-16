import { NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { PIPELINE_ITEM_STATUSES, type PipelineItemStatus } from '@/lib/contracts/persona-pipeline';

export interface RpcError {
  code?: string;
  message?: string;
}

export interface PipelineItemView {
  id: string;
  personaId: string;
  pipelineId: string;
  parentItemId: string | null;
  pipelineVersion: number;
  nodeId: string;
  status: PipelineItemStatus;
  claimExpiresAt: string | null;
  claimToken: string | null;
  loopCount: number;
  rejectComments: unknown[];
  output: unknown;
  createdAt: string;
}

export interface PipelineGateItem extends PipelineItemView {
  pipelineSlug: string | null;
  nodeLabel: string | null;
  overdue: boolean;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isPipelineItemStatus(value: string): value is PipelineItemStatus {
  return (PIPELINE_ITEM_STATUSES as readonly string[]).includes(value);
}

function presentPipelineItem(value: unknown): PipelineItemView | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== 'string' || typeof value.persona_id !== 'string' || typeof value.node_id !== 'string') return null;
  if (typeof value.pipeline_id !== 'string') return null;
  if (typeof value.pipeline_version !== 'number' || typeof value.status !== 'string' || !isPipelineItemStatus(value.status)) return null;
  if (typeof value.loop_count !== 'number' || typeof value.created_at !== 'string') return null;
  const claimExpiresAt = value.claim_expires_at === null || typeof value.claim_expires_at === 'string' ? value.claim_expires_at : null;
  if (value.claim_expires_at !== null && typeof value.claim_expires_at !== 'string') return null;
  const parentItemId = typeof value.parent_item_id === 'string' ? value.parent_item_id : null;
  const claimToken = typeof value.claim_token === 'string' ? value.claim_token : null;
  return {
    id: value.id,
    personaId: value.persona_id,
    pipelineId: value.pipeline_id,
    parentItemId,
    pipelineVersion: value.pipeline_version,
    nodeId: value.node_id,
    status: value.status,
    claimExpiresAt,
    claimToken,
    loopCount: value.loop_count,
    rejectComments: Array.isArray(value.reject_comments) ? value.reject_comments : [],
    output: value.output ?? null,
    createdAt: value.created_at,
  };
}

export function sqlFailure(route: string, error: RpcError, notFoundCode: string): NextResponse {
  if (error.code === 'PT404') {
    return apiErrorResponse(404, 'Not found.', { route, code: notFoundCode, field: 'personaId', cause: error });
  }
  if (error.code === 'PT409') {
    return apiErrorResponse(409, 'The pipeline item is no longer claimed.', {
      route,
      code: ERROR_CODES.PIPELINE_ITEM_CONFLICT,
      cause: error,
    });
  }
  if (error.code === 'PT400') {
    return apiErrorResponse(400, 'The pipeline item cannot make that move.', {
      route,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'action',
      cause: error,
    });
  }
  return apiErrorResponse(500, 'The pipeline request failed.', { route, code: ERROR_CODES.INTERNAL_ERROR, cause: error });
}

export function firstRow(data: unknown): unknown {
  return Array.isArray(data) ? data[0] : undefined;
}

export function presentPipelineItems(rows: unknown): PipelineItemView[] {
  if (!Array.isArray(rows)) return [];
  const items: PipelineItemView[] = [];
  for (const row of rows) {
    const item = presentPipelineItem(row);
    if (item !== null) items.push(item);
  }
  return items;
}

export async function oneItem(route: string, data: unknown, error: RpcError | null, empty: 'null' | 'missing'): Promise<NextResponse> {
  if (error) return sqlFailure(route, error, ERROR_CODES.PIPELINE_ITEM_NOT_FOUND);
  const row = firstRow(data);
  if (row === undefined) {
    if (empty === 'null') return NextResponse.json({ success: true, item: null });
    return apiErrorResponse(500, 'The pipeline request returned nothing.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  const item = presentPipelineItem(row);
  if (item === null) {
    return apiErrorResponse(500, 'The pipeline request returned an unreadable item.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  return NextResponse.json({ success: true, item });
}
