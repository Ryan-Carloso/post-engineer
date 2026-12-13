import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { presentPipelineItems, type PipelineGateItem } from '@/lib/pipeline-item-view';
import type { PipelineItemStatus } from '@/lib/contracts/persona-pipeline';

const ITEM_COLUMNS =
  'id, persona_id, pipeline_id, parent_item_id, pipeline_version, node_id, status, claim_expires_at, loop_count, reject_comments, output, created_at';
const GATE_NODE_TYPE = 'human_approval';
export const GATE_OVERDUE_MS = 24 * 60 * 60 * 1000;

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

interface GateNode {
  personaId: string;
  label: string | null;
}

function gateKey(pipelineId: string, version: number, nodeId: string): string {
  return `${pipelineId}|${version}|${nodeId}`;
}

function readGateNodes(row: unknown): Array<{ pipelineId: string; version: number; gates: Map<string, GateNode> }> {
  if (typeof row !== 'object' || row === null) return [];
  const { id, persona_id: personaId, version, nodes } = row as Record<string, unknown>;
  if (typeof id !== 'string' || typeof personaId !== 'string' || typeof version !== 'number') return [];
  if (!Array.isArray(nodes)) return [];
  const gates = new Map<string, GateNode>();
  for (const node of nodes) {
    if (typeof node !== 'object' || node === null) continue;
    const { id: nodeId, type, label } = node as Record<string, unknown>;
    if (typeof nodeId !== 'string' || type !== GATE_NODE_TYPE) continue;
    gates.set(gateKey(id, version, nodeId), { personaId, label: typeof label === 'string' ? label : null });
  }
  return [{ pipelineId: id, version, gates }];
}

function gateIndex(rows: unknown): { gates: Map<string, GateNode>; pipelineIds: string[]; nodeIds: string[] } {
  const gates = new Map<string, GateNode>();
  const pipelineIds = new Set<string>();
  if (Array.isArray(rows)) {
    for (const row of rows) {
      for (const entry of readGateNodes(row)) {
        pipelineIds.add(entry.pipelineId);
        for (const [key, gate] of entry.gates) gates.set(key, gate);
      }
    }
  }
  const nodeIds = new Set<string>();
  for (const key of gates.keys()) {
    const parts = key.split('|');
    nodeIds.add(parts[parts.length - 1]);
  }
  return { gates, pipelineIds: [...pipelineIds], nodeIds: [...nodeIds] };
}

function presentGateItems(rows: unknown, gates: Map<string, GateNode>, now: number): PipelineGateItem[] {
  if (!Array.isArray(rows)) return [];
  const items: PipelineGateItem[] = [];
  const presented = presentPipelineItems(rows);
  for (const item of presented) {
    const gate = gates.get(gateKey(item.pipelineId, item.pipelineVersion, item.nodeId));
    if (gate === undefined) continue;
    const createdAt = Date.parse(item.createdAt);
    items.push({
      ...item,
      personaId: gate.personaId,
      nodeLabel: gate.label,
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
  const supabase = createSupabaseServiceClient();
  const graphs = await supabase
    .from('persona_pipelines')
    .select('id, persona_id, version, nodes')
    .eq('user_id', userId);
  if (graphs.error) {
    return apiErrorResponse(500, 'Failed to load the pipelines.', {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: graphs.error,
    });
  }
  const index = gateIndex(graphs.data);
  if (index.nodeIds.length === 0) return NextResponse.json({ success: true, items: [] });
  const { data, error } = await supabase
    .from('persona_pipeline_items')
    .select(ITEM_COLUMNS)
    .eq('user_id', userId)
    .eq('status', 'ready')
    .in('pipeline_id', index.pipelineIds)
    .in('node_id', index.nodeIds)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (error) {
    return apiErrorResponse(500, 'Failed to load the pipeline items.', {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: error,
    });
  }
  return NextResponse.json({ success: true, items: presentGateItems(data, index.gates, now) });
}
