import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import {
  PIPELINE_DEFAULT_SLUG,
  defaultPersonaPipelineGraph,
  parsePersonaPipelineGraph,
  type PersonaPipelineGraph,
  type PipelinePayload,
  type PipelineTemplateSummary,
} from '@/lib/contracts/persona-pipeline';
import { PIPELINE_TEMPLATES, matchPipelineTemplate } from '@/lib/contracts/persona-pipeline-templates';
import type { PipelineCaller, PipelineTarget } from '@/lib/persona-pipeline-request';
import { firstRow, isRecord, oneItem, sqlFailure, type RpcError } from '@/lib/pipeline-item-view';

interface NodeQueueCounts {
  ready: number;
  claimed: number;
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

function queueSummary(rows: unknown): { ready: number; claimed: number; oldestReadyAt: string | null } {
  let ready = 0;
  let claimed = 0;
  let oldestReadyAt: string | null = null;
  if (!Array.isArray(rows)) return { ready, claimed, oldestReadyAt };
  for (const row of rows) {
    if (!isRecord(row) || typeof row.total !== 'number') continue;
    if (row.status === 'ready') {
      ready += row.total;
      if (typeof row.oldest_ready_at === 'string' && (oldestReadyAt === null || row.oldest_ready_at < oldestReadyAt)) {
        oldestReadyAt = row.oldest_ready_at;
      }
    }
    if (row.status === 'claimed') claimed += row.total;
  }
  return { ready, claimed, oldestReadyAt };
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

function templateSummary(graph: PersonaPipelineGraph): PipelineTemplateSummary | null {
  const slug = matchPipelineTemplate(graph);
  if (slug === null) return null;
  const template = PIPELINE_TEMPLATES[slug];
  return {
    slug: template.slug,
    name: template.name,
    roles: template.roles.map((entry) => ({
      nodeId: entry.nodeId,
      role: entry.role,
      suggestedPromptKind: entry.suggestedPromptKind,
    })),
  };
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
  const parsed = parsePersonaPipelineGraph({ nodes: row.nodes, edges: row.edges }, true);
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
    template: templateSummary(graph),
    nodes: graph.nodes,
    edges: graph.edges,
    counts: countsByNode(counts.data),
    queue: queueSummary(counts.data),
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
    p_machine: caller.machine,
  });
  if (saved.error?.code === 'PT403') return gateOwnerOnly(route);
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
    template: templateSummary(graph),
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

function pipelineFailure(error: RpcError | null, route: string): NextResponse | null {
  if (error?.code !== 'PT404') return null;
  return apiErrorResponse(404, 'Pipeline not found.', {
    route,
    code: ERROR_CODES.PIPELINE_NOT_FOUND,
    field: 'pipeline',
  });
}

function gateOwnerOnly(route: string): NextResponse {
  return apiErrorResponse(403, 'Only the owner decides a gate: approve it on the site.', {
    route,
    code: ERROR_CODES.PIPELINE_GATE_OWNER_ONLY,
    field: 'nodeId',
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
  const result = await createSupabaseServiceClient().rpc('claim_next_pipeline_item', {
    p_user_id: caller.userId,
    p_persona_id: personaId,
    p_slug: slug,
    p_node_id: nodeId,
    p_machine: caller.machine,
    p_now: now,
  });
  const missing = pipelineFailure(result.error, route);
  if (missing !== null) return missing;
  if (result.error?.code === 'PT403') return gateOwnerOnly(route);
  if (caller.machine && (result.data === null || (Array.isArray(result.data) && result.data.length === 0))) {
    const gate = await gateNode(caller, personaId, slug, nodeId, route);
    if (gate instanceof NextResponse) return gate;
    if (gate) return gateOwnerOnly(route);
  }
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
  claimToken: string,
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
    p_machine: caller.machine,
    p_claim_token: claimToken,
  });
  if (result.error?.code === 'PT403') return gateOwnerOnly(route);
  return oneItem(route, submittedRow(result.data, itemId), result.error, 'missing');
}
