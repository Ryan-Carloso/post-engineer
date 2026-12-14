import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { presentPipelineItems, type PipelineGateItem } from '@/lib/pipeline-item-view';
import type { PipelineItemStatus } from '@/lib/contracts/persona-pipeline';

const ITEM_COLUMNS =
  'id, persona_id, pipeline_id, parent_item_id, pipeline_version, node_id, status, claim_expires_at, claim_token, loop_count, reject_comments, output, created_at';
const GATE_OVERDUE_MS = 24 * 60 * 60 * 1000;

export interface PipelineItemFilters {
  personaId: string;
  status: PipelineItemStatus | null;
  nodeId: string | null;
  limit: number;
}

export async function listItemsForOwner(
  userId: string,
  filters: PipelineItemFilters,
  route: string,
): Promise<NextResponse> {
  let query = createSupabaseServiceClient()
    .from('persona_pipeline_items')
    .select(ITEM_COLUMNS)
    .eq('user_id', userId)
    .eq('persona_id', filters.personaId);
  if (filters.status !== null) query = query.eq('status', filters.status);
  if (filters.nodeId !== null) query = query.eq('node_id', filters.nodeId);
  const { data, error } = await query.order('created_at', { ascending: true }).limit(filters.limit);
  if (error) {
    return apiErrorResponse(500, 'Failed to load the pipeline items.', {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: error,
    });
  }
  return NextResponse.json({ success: true, items: presentPipelineItems(data) });
}

function presentGateItems(rows: unknown, now: number): PipelineGateItem[] {
  if (!Array.isArray(rows)) return [];
  const items: PipelineGateItem[] = [];
  const presented = presentPipelineItems(rows);
  for (let index = 0; index < presented.length; index += 1) {
    const item = presented[index];
    const row = rows[index];
    if (item === undefined || typeof row !== 'object' || row === null) continue;
    const { node_label: label, pipeline_slug: pipelineSlug } = row as Record<string, unknown>;
    const createdAt = Date.parse(item.createdAt);
    items.push({
      ...item,
      pipelineSlug: typeof pipelineSlug === 'string' ? pipelineSlug : null,
      nodeLabel: typeof label === 'string' ? label : null,
      overdue: Number.isFinite(createdAt) && now - createdAt > GATE_OVERDUE_MS,
    });
  }
  return items;
}

export async function listGateItemsForOwner(
  userId: string,
  limit: number,
  route: string,
  now: number = Date.now(),
): Promise<NextResponse> {
  const { data, error } = await createSupabaseServiceClient().rpc('list_gate_items', {
    p_user_id: userId,
    p_limit: limit,
  });
  if (error) {
    return apiErrorResponse(500, 'Failed to load the pipeline items.', {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: error,
    });
  }
  return NextResponse.json({ success: true, items: presentGateItems(data, now) });
}
