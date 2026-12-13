import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import {
  PIPELINE_DEFAULT_SLUG,
  PIPELINE_ITEM_STATUSES,
  defaultPersonaPipelineGraph,
  parsePersonaPipelineGraph,
  type PersonaPipelineGraph,
  type PipelineDecision,
  type PipelineItemStatus,
  type PipelinePayload,
} from '@/lib/contracts/persona-pipeline';
import type { PipelineCaller, PipelineTarget } from '@/lib/persona-pipeline-request';

interface RpcError {
  code?: string;
  message?: string;
}

interface PipelineItemView {
  id: string;
  personaId: string;
  pipelineId: string;
  parentItemId: string | null;
  pipelineVersion: number;
  nodeId: string;
  status: PipelineItemStatus;
  claimExpiresAt: string | null;
  loopCount: number;
  rejectComments: unknown[];
  output: unknown;
  createdAt: string;
}

interface NodeQueueCounts {
  ready: number;
  claimed: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStatus(value: string): value is PipelineItemStatus {
  return (PIPELINE_ITEM_STATUSES as readonly string[]).includes(value);
}

function presentPipelineItem(value: unknown): PipelineItemView | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== 'string' || typeof value.persona_id !== 'string' || typeof value.node_id !== 'string') return null;
  if (typeof value.pipeline_id !== 'string') return null;
  if (typeof value.pipeline_version !== 'number' || typeof value.status !== 'string' || !isStatus(value.status)) return null;
  if (typeof value.loop_count !== 'number' || typeof value.created_at !== 'string') return null;
  const claimExpiresAt = value.claim_expires_at === null || typeof value.claim_expires_at === 'string' ? value.claim_expires_at : null;
  if (value.claim_expires_at !== null && typeof value.claim_expires_at !== 'string') return null;
  const parentItemId = typeof value.parent_item_id === 'string' ? value.parent_item_id : null;
  return {
    id: value.id,
    personaId: value.persona_id,
    pipelineId: value.pipeline_id,
    parentItemId,
    pipelineVersion: value.pipeline_version,
    nodeId: value.node_id,
    status: value.status,
    claimExpiresAt,
    loopCount: value.loop_count,
    rejectComments: Array.isArray(value.reject_comments) ? value.reject_comments : [],
    output: value.output ?? null,
    createdAt: value.created_at,
  };
}

function sqlFailure(route: string, error: RpcError, notFoundCode: string): NextResponse {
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
      cause: error,
    });
  }
  return apiErrorResponse(500, 'The pipeline request failed.', { route, code: ERROR_CODES.INTERNAL_ERROR, cause: error });
}

function firstRow(data: unknown): unknown {
  return Array.isArray(data) ? data[0] : undefined;
}

async function ownedPersona(caller: PipelineCaller, personaId: string, route: string): Promise<true | NextResponse> {
  const { data, error } = await createSupabaseServiceClient()
    .from('personas')
    .select('id')
    .eq('id', personaId)
    .eq('user_id', caller.userId)
    .maybeSingle();
  if (error) {
    return apiErrorResponse(500, 'Failed to load the persona.', { route, code: ERROR_CODES.INTERNAL_ERROR, cause: error });
  }
  if (data === null) {
    return apiErrorResponse(404, 'Persona not found.', { route, code: ERROR_CODES.PERSONA_NOT_FOUND, field: 'personaId' });
  }
  return true;
}

function countsByNode(rows: unknown): Record<string, NodeQueueCounts> {
  const counts: Record<string, NodeQueueCounts> = {};
  if (!Array.isArray(rows)) return counts;
  for (const row of rows) {
    if (!isRecord(row) || typeof row.node_id !== 'string' || typeof row.total !== 'number') continue;
    if (row.status !== 'ready' && row.status !== 'claimed') continue;
    const entry = counts[row.node_id] ?? { ready: 0, claimed: 0 };
    entry[row.status] = row.total;
    counts[row.node_id] = entry;
  }
  return counts;
}

interface StoredPipeline {
  version: unknown;
  nodes: unknown;
  edges: unknown;
  slug: unknown;
  name: unknown;
  is_default: unknown;
}

const PIPELINE_COLUMNS = 'version, nodes, edges, slug, name, is_default';

function pipelineQuery(caller: PipelineCaller, personaId: string) {
  return createSupabaseServiceClient()
    .from('persona_pipelines')
    .select(PIPELINE_COLUMNS)
    .eq('persona_id', personaId)
    .eq('user_id', caller.userId);
}

async function loadStoredPipeline(
  caller: PipelineCaller,
  personaId: string,
  slug: string | null,
  route: string,
): Promise<StoredPipeline | null | NextResponse> {
  const scoped =
    slug === null ? pipelineQuery(caller, personaId).eq('is_default', true) : pipelineQuery(caller, personaId).eq('slug', slug);
  const { data, error } = await scoped.order('version', { ascending: false }).limit(1).maybeSingle();
  if (error) {
    return apiErrorResponse(500, 'Failed to load the pipeline.', { route, code: ERROR_CODES.INTERNAL_ERROR, cause: error });
  }
  if (data !== null || slug !== null) return (data as StoredPipeline | null) ?? null;
  const fallback = await pipelineQuery(caller, personaId)
    .eq('slug', PIPELINE_DEFAULT_SLUG)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (fallback.error) {
    return apiErrorResponse(500, 'Failed to load the pipeline.', {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: fallback.error,
    });
  }
  return (fallback.data as StoredPipeline | null) ?? null;
}

function storedGraph(row: StoredPipeline, route: string): { version: number; graph: PersonaPipelineGraph } | NextResponse {
  const parsed = parsePersonaPipelineGraph({ nodes: row.nodes, edges: row.edges });
  if (!parsed.ok || typeof row.version !== 'number') {
    return apiErrorResponse(500, 'The stored pipeline graph is invalid.', {
      route,
      code: ERROR_CODES.INTERNAL_ERROR,
      cause: parsed.ok ? undefined : new Error(parsed.error),
    });
  }
  return { version: row.version, graph: parsed.value };
}

export async function readPipeline(
  caller: PipelineCaller,
  personaId: string,
  target: PipelineTarget,
  route: string,
): Promise<NextResponse> {
  const owned = await ownedPersona(caller, personaId, route);
  if (owned instanceof NextResponse) return owned;
  const stored = await loadStoredPipeline(caller, personaId, target.slug, route);
  if (stored instanceof NextResponse) return stored;
  if (stored === null && target.slug !== null) {
    return apiErrorResponse(404, 'Pipeline not found.', {
      route,
      code: ERROR_CODES.PIPELINE_NOT_FOUND,
      field: 'pipeline',
    });
  }
  const loaded = stored === null ? null : storedGraph(stored, route);
  if (loaded instanceof NextResponse) return loaded;
  const counts = await createSupabaseServiceClient().rpc('pipeline_item_counts', {
    p_user_id: caller.userId,
    p_persona_id: personaId,
    p_slug: target.slug,
  });
  if (counts.error) {
    return apiErrorResponse(500, 'Failed to load the pipeline.', { route, code: ERROR_CODES.INTERNAL_ERROR, cause: counts.error });
  }
  const graph = loaded?.graph ?? defaultPersonaPipelineGraph();
  return NextResponse.json({
    success: true,
    pipeline: typeof stored?.slug === 'string' ? stored.slug : target.slug ?? PIPELINE_DEFAULT_SLUG,
    name: typeof stored?.name === 'string' ? stored.name : target.name ?? 'Pipeline',
    isDefault: typeof stored?.is_default === 'boolean' ? stored.is_default : target.isDefault ?? true,
    version: loaded?.version ?? null,
    nodes: graph.nodes,
    edges: graph.edges,
    counts: countsByNode(counts.data),
  });
}

export async function savePipeline(
  caller: PipelineCaller,
  personaId: string,
  target: PipelineTarget,
  graph: PersonaPipelineGraph,
  route: string,
): Promise<NextResponse> {
  const saved = await createSupabaseServiceClient().rpc('save_persona_pipeline', {
    p_user_id: caller.userId,
    p_persona_id: personaId,
    p_slug: target.slug,
    p_name: target.name,
    p_is_default: target.isDefault,
    p_nodes: graph.nodes,
    p_edges: graph.edges,
  });
  if (saved.error) return sqlFailure(route, saved.error, ERROR_CODES.PERSONA_NOT_FOUND);
  const row = firstRow(saved.data);
  if (!isRecord(row) || typeof row.version !== 'number') {
    return apiErrorResponse(500, 'Failed to save the pipeline.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  return NextResponse.json({
    success: true,
    pipeline: typeof row.slug === 'string' ? row.slug : target.slug ?? PIPELINE_DEFAULT_SLUG,
    name: typeof row.name === 'string' ? row.name : target.name ?? 'Pipeline',
    isDefault: typeof row.is_default === 'boolean' ? row.is_default : target.isDefault ?? false,
    version: row.version,
    nodes: graph.nodes,
    edges: graph.edges,
  });
}

async function itemPersona(caller: PipelineCaller, itemId: string, route: string): Promise<string | NextResponse> {
  const { data, error } = await createSupabaseServiceClient()
    .from('persona_pipeline_items')
    .select('persona_id')
    .eq('id', itemId)
    .eq('user_id', caller.userId)
    .maybeSingle();
  if (error) {
    return apiErrorResponse(500, 'Failed to load the pipeline item.', { route, code: ERROR_CODES.INTERNAL_ERROR, cause: error });
  }
  if (data === null || typeof data.persona_id !== 'string') {
    return apiErrorResponse(404, 'Pipeline item not found.', { route, code: ERROR_CODES.PIPELINE_ITEM_NOT_FOUND, field: 'itemId' });
  }
  return data.persona_id;
}

async function assertItemPersona(caller: PipelineCaller, itemId: string, route: string): Promise<NextResponse | null> {
  const personaId = await itemPersona(caller, itemId, route);
  if (personaId instanceof NextResponse) return personaId;
  if (caller.personaIds !== null && !caller.personaIds.includes(personaId)) {
    return apiErrorResponse(403, 'This API key cannot access this persona.', {
      route,
      code: ERROR_CODES.PERSONA_SCOPE_DENIED,
      field: 'itemId',
    });
  }
  return null;
}

async function oneItem(route: string, data: unknown, error: RpcError | null, empty: 'null' | 'missing'): Promise<NextResponse> {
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

function pipelineFailure(error: RpcError | null, route: string): NextResponse | null {
  if (error?.code !== 'PT404') return null;
  return apiErrorResponse(404, 'Pipeline not found.', {
    route,
    code: ERROR_CODES.PIPELINE_NOT_FOUND,
    field: 'pipeline',
  });
}

export async function enqueueItem(
  caller: PipelineCaller,
  personaId: string,
  slug: string | null,
  payload: PipelinePayload | null,
  route: string,
): Promise<NextResponse> {
  const result = await createSupabaseServiceClient().rpc('enqueue_pipeline_item', {
    p_user_id: caller.userId,
    p_persona_id: personaId,
    p_slug: slug,
    p_output: payload,
  });
  const missing = pipelineFailure(result.error, route);
  if (missing !== null) return missing;
  return oneItem(route, result.data, result.error, 'missing');
}

async function gateNode(
  caller: PipelineCaller,
  personaId: string,
  slug: string | null,
  nodeId: string,
  route: string,
): Promise<boolean | NextResponse> {
  const stored = await loadStoredPipeline(caller, personaId, slug, route);
  if (stored instanceof NextResponse) return stored;
  if (stored === null || !Array.isArray(stored.nodes)) return false;
  return stored.nodes.some((node) => isRecord(node) && node.id === nodeId && node.type === 'human_approval');
}

export async function claimItem(
  caller: PipelineCaller,
  personaId: string,
  slug: string | null,
  nodeId: string,
  now: string,
  route: string,
): Promise<NextResponse> {
  const gate = await gateNode(caller, personaId, slug, nodeId, route);
  if (gate instanceof NextResponse) return gate;
  if (gate && caller.machine) {
    return apiErrorResponse(403, 'Only the owner decides a gate: approve it on the site.', {
      route,
      code: ERROR_CODES.PIPELINE_GATE_OWNER_ONLY,
      field: 'nodeId',
    });
  }
  const result = await createSupabaseServiceClient().rpc('claim_next_pipeline_item', {
    p_user_id: caller.userId,
    p_persona_id: personaId,
    p_slug: slug,
    p_node_id: nodeId,
    p_now: now,
  });
  const missing = pipelineFailure(result.error, route);
  if (missing !== null) return missing;
  return oneItem(route, result.data, result.error, 'null');
}

function submittedRow(data: unknown, itemId: string): unknown {
  if (!Array.isArray(data)) return data;
  const parent = data.find((row) => isRecord(row) && row.id === itemId);
  return parent === undefined ? data : [parent];
}

export async function submitItems(
  caller: PipelineCaller,
  itemId: string,
  items: PipelinePayload[],
  now: string,
  route: string,
): Promise<NextResponse> {
  const denied = await assertItemPersona(caller, itemId, route);
  if (denied !== null) return denied;
  const result = await createSupabaseServiceClient().rpc('submit_pipeline_item', {
    p_user_id: caller.userId,
    p_item_id: itemId,
    p_items: items,
    p_now: now,
  });
  return oneItem(route, submittedRow(result.data, itemId), result.error, 'missing');
}

export async function rejectItem(caller: PipelineCaller, itemId: string, comment: string, now: string, route: string): Promise<NextResponse> {
  const denied = await assertItemPersona(caller, itemId, route);
  if (denied !== null) return denied;
  const result = await createSupabaseServiceClient().rpc('reject_pipeline_item', {
    p_user_id: caller.userId,
    p_item_id: itemId,
    p_comment: comment,
    p_now: now,
  });
  return oneItem(route, result.data, result.error, 'missing');
}

export async function decideItem(
  caller: PipelineCaller,
  itemId: string,
  decision: PipelineDecision,
  comment: string | null,
  now: string,
  route: string,
): Promise<NextResponse> {
  const denied = await assertItemPersona(caller, itemId, route);
  if (denied !== null) return denied;
  if (caller.machine) {
    return apiErrorResponse(403, 'Only the owner decides a gate: approve it on the site.', {
      route,
      code: ERROR_CODES.PIPELINE_GATE_OWNER_ONLY,
      field: 'itemId',
    });
  }
  const result = await createSupabaseServiceClient().rpc('decide_pipeline_item', {
    p_user_id: caller.userId,
    p_item_id: itemId,
    p_decision: decision,
    p_comment: comment,
    p_now: now,
  });
  return oneItem(route, result.data, result.error, 'missing');
}
