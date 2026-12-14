import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

export const PIPELINE_NODE_TYPES = [
  'ideas',
  'script',
  'generate',
  'review',
  'edit',
  'custom',
  'human_approval',
  'schedule',
] as const;
const PIPELINE_EDGE_KINDS = ['forward', 'reject'] as const;
export const PIPELINE_ITEM_STATUSES = ['ready', 'claimed', 'done', 'failed'] as const;
export const PIPELINE_DEFAULT_MAX_LOOPS = 3;
const PIPELINE_MIN_NODES = 2;
export const PIPELINE_DEFAULT_CLAIM_LEASE_MINUTES = 15;
const PIPELINE_CLAIM_LEASE_MAX_MINUTES = 1440;
const PIPELINE_MAX_NODES = 24;
const PIPELINE_MAX_EDGES = 48;
const PIPELINE_BOT_ROLE_MAX = 40;
const PIPELINE_TOOL_MAX = 40;
const PIPELINE_LABEL_MAX = 60;
const PIPELINE_INSTRUCTIONS_MAX = 2000;
const PIPELINE_ROUTINE_COUNT_MAX = 100;
const ROUTINE_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const PIPELINE_OUTPUT_MAX = 20000;
const PIPELINE_REJECT_COMMENT_MAX = 1000;
export const PIPELINE_GRAPH_MAX_BYTES = 65536;
export const PIPELINE_BODY_MAX_BYTES = 262144;

export type PipelineNodeType = (typeof PIPELINE_NODE_TYPES)[number];
export type PipelineItemStatus = (typeof PIPELINE_ITEM_STATUSES)[number];
export type PipelineGraphIssue =
  | 'invalid'
  | 'start_count'
  | 'schedule_missing'
  | 'dangling_edge'
  | 'forward_cycle'
  | 'unbounded_cycle'
  | 'parallel_branch'
  | 'reject_target'
  | 'unreachable'
  | 'custom_label'
  | 'min_nodes'
  | 'orphan_node';

export const NODE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function plainText(min: number, max: number) {
  return z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((value) => {
      for (let index = 0; index < value.length; index += 1) {
        const code = value.charCodeAt(index);
        if (code < 32 || code === 127) return false;
      }
      return true;
    }, { message: 'must be text without control characters' });
}

const nodeId = z.string().regex(NODE_ID, 'must be a short id');

const PIPELINE_SLUG = /^[a-z0-9][a-z0-9-]{0,47}$/;
export const PIPELINE_DEFAULT_SLUG = 'default';
export const PipelineSlugSchema = z.string().regex(PIPELINE_SLUG, 'must be a short slug');
export type PipelineDecision = 'approve' | 'reject';

const finiteCoordinate = z.number().finite().min(-20000).max(20000);

const PipelineRoutineSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('queue') }),
  z.strictObject({
    kind: z.literal('daily'),
    at: z.string().regex(ROUTINE_TIME, 'must be HH:MM'),
    count: z.number().int().min(1).max(PIPELINE_ROUTINE_COUNT_MAX).optional(),
  }),
]);

const PipelineNodeConfigSchema = z.strictObject({
  botRole: plainText(1, PIPELINE_BOT_ROLE_MAX),
  tool: plainText(0, PIPELINE_TOOL_MAX),
  claimLeaseMinutes: z.number().int().min(1).max(PIPELINE_CLAIM_LEASE_MAX_MINUTES),
  captions: z.boolean(),
  rejectTargetId: nodeId.optional(),
  maxLoops: z.number().int().min(1).max(20).optional(),
  label: plainText(1, PIPELINE_LABEL_MAX).optional(),
  instructions: plainText(0, PIPELINE_INSTRUCTIONS_MAX).optional(),
  routine: PipelineRoutineSchema.optional(),
});

export const PipelineNodeSchema = z.strictObject({
  id: nodeId,
  type: z.enum(PIPELINE_NODE_TYPES),
  position: z.strictObject({ x: finiteCoordinate, y: finiteCoordinate }),
  size: z
    .strictObject({
      width: z.number().int().min(200).max(560),
      height: z.number().int().min(90).max(720),
    })
    .optional(),
  config: PipelineNodeConfigSchema,
});

export const PipelineEdgeSchema = z.strictObject({
  id: nodeId,
  source: nodeId,
  target: nodeId,
  kind: z.enum(PIPELINE_EDGE_KINDS),
});

const PersonaPipelineGraphSchema = z.strictObject({
  nodes: z.array(PipelineNodeSchema).min(1).max(PIPELINE_MAX_NODES),
  edges: z.array(PipelineEdgeSchema).max(PIPELINE_MAX_EDGES),
});

const PIPELINE_LINK_MAX = 2048;
const PIPELINE_ITEMS_MAX = 10;
const PIPELINE_MEDIA_KINDS = ['video', 'image', 'audio'] as const;

const pipelineLink = z
  .string()
  .max(PIPELINE_LINK_MAX)
  .refine((value) => value.startsWith('https://') || value.startsWith('http://'), { message: 'must be a link' });

const PipelineMediaSchema = z.strictObject({
  url: pipelineLink,
  kind: z.enum(PIPELINE_MEDIA_KINDS),
});

export const PipelinePayloadSchema = z
  .strictObject({
    text: plainText(1, PIPELINE_OUTPUT_MAX).optional(),
    links: z.array(pipelineLink).min(1).max(PIPELINE_ITEMS_MAX).optional(),
    media: z.array(PipelineMediaSchema).min(1).max(PIPELINE_ITEMS_MAX).optional(),
  })
  .refine((value) => value.text !== undefined || value.links !== undefined || value.media !== undefined, {
    message: 'needs text, a link or media',
  });

export const PipelinePayloadListSchema = z.array(PipelinePayloadSchema).min(1).max(PIPELINE_ITEMS_MAX);

export type PipelinePayload = z.infer<typeof PipelinePayloadSchema>;

export const PipelineRejectCommentSchema = plainText(1, PIPELINE_REJECT_COMMENT_MAX);

export const PipelineNameSchema = plainText(1, PIPELINE_LABEL_MAX);

type PipelineNodeConfig = z.infer<typeof PipelineNodeConfigSchema>;
export type PipelineNode = z.infer<typeof PipelineNodeSchema>;
type PipelineEdge = z.infer<typeof PipelineEdgeSchema>;
export type PersonaPipelineGraph = z.infer<typeof PersonaPipelineGraphSchema>;

type ParsedPipelineGraph =
  | { ok: true; value: PersonaPipelineGraph }
  | { ok: false; issue: PipelineGraphIssue; error: string };

function graphError(issue: PipelineGraphIssue): ParsedPipelineGraph {
  return { ok: false, issue, error: `graph: ${issue}` };
}

function zodIssue(error: z.ZodError): ParsedPipelineGraph {
  const issue = error.issues[0];
  const path = issue === undefined ? 'graph' : ['graph', ...issue.path.map(String)].join('.');
  return { ok: false, issue: 'invalid', error: `${path}: ${issue?.message ?? 'invalid'}` };
}

interface Directed {
  forwardOut: Map<string, string[]>;
  forwardIn: Map<string, string[]>;
}

function directed(edges: readonly PipelineEdge[]): Directed {
  const forwardOut = new Map<string, string[]>();
  const forwardIn = new Map<string, string[]>();
  for (const edge of edges) {
    if (edge.kind !== 'forward') continue;
    const out = forwardOut.get(edge.source) ?? [];
    out.push(edge.target);
    forwardOut.set(edge.source, out);
    const incoming = forwardIn.get(edge.target) ?? [];
    incoming.push(edge.source);
    forwardIn.set(edge.target, incoming);
  }
  return { forwardOut, forwardIn };
}

function forwardCycle(nodeIds: readonly string[], forwardOut: Map<string, string[]>): boolean {
  const color = new Map<string, 'open' | 'done'>();
  function visit(id: string): boolean {
    color.set(id, 'open');
    for (const next of forwardOut.get(id) ?? []) {
      const state = color.get(next);
      if (state === 'open') return true;
      if (state !== 'done' && visit(next)) return true;
    }
    color.set(id, 'done');
    return false;
  }
  for (const id of nodeIds) {
    if (color.has(id)) continue;
    if (visit(id)) return true;
  }
  return false;
}

function walkForward(startId: string, forwardOut: Map<string, string[]>): { order: string[] } | { issue: 'forward_cycle' } {
  const order: string[] = [];
  const seen = new Set<string>();
  let current: string | undefined = startId;
  while (current !== undefined) {
    if (seen.has(current)) return { issue: 'forward_cycle' };
    seen.add(current);
    order.push(current);
    const next: string[] = forwardOut.get(current) ?? [];
    current = next[0];
  }
  return { order };
}

function cycleMissesReject(nodeIds: readonly string[], edges: readonly PipelineEdge[]): boolean {
  const adjacency = new Map<string, Array<{ target: string; kind: PipelineEdge['kind'] }>>();
  for (const id of nodeIds) adjacency.set(id, []);
  for (const edge of edges) adjacency.get(edge.source)?.push({ target: edge.target, kind: edge.kind });
  const color = new Map<string, 'open' | 'done'>();
  const stack: Array<{ id: string; kind: PipelineEdge['kind'] | null }> = [];

  function visit(id: string): boolean {
    color.set(id, 'open');
    for (const next of adjacency.get(id) ?? []) {
      stack.push({ id: next.target, kind: next.kind });
      const state = color.get(next.target);
      if (state === 'open') {
        const start = stack.findIndex((frame) => frame.id === next.target);
        const cycle = stack.slice(start);
        if (cycle.every((frame) => frame.kind !== 'reject')) return true;
      } else if (state !== 'done' && visit(next.target)) {
        return true;
      }
      stack.pop();
    }
    color.set(id, 'done');
    return false;
  }

  for (const id of nodeIds) {
    if (color.has(id)) continue;
    stack.push({ id, kind: null });
    if (visit(id)) return true;
    stack.pop();
  }
  return false;
}

function structuralIssue(graph: PersonaPipelineGraph): PipelineGraphIssue | null {
  const nodeIds = graph.nodes.map((node) => node.id);
  if (new Set(nodeIds).size !== nodeIds.length) return 'invalid';
  if (new Set(graph.edges.map((edge) => edge.id)).size !== graph.edges.length) return 'invalid';
  if (graph.nodes.some((node) => node.type === 'custom' && node.config.label === undefined)) return 'custom_label';
  if (graph.nodes.length < PIPELINE_MIN_NODES) return 'min_nodes';
  const known = new Set(nodeIds);
  for (const edge of graph.edges) {
    if (!known.has(edge.source) || !known.has(edge.target) || edge.source === edge.target) return 'dangling_edge';
  }
  const wired = new Set<string>();
  for (const edge of graph.edges) {
    wired.add(edge.source);
    wired.add(edge.target);
  }
  const { forwardOut, forwardIn } = directed(graph.edges);
  if (forwardCycle(nodeIds, forwardOut)) return 'forward_cycle';
  if (nodeIds.some((id) => !wired.has(id))) return 'orphan_node';
  for (const id of nodeIds) {
    if ((forwardOut.get(id) ?? []).length > 1 || (forwardIn.get(id) ?? []).length > 1) return 'parallel_branch';
  }
  const starts = graph.nodes.filter((node) => (forwardIn.get(node.id) ?? []).length === 0);
  if (starts.length !== 1) return 'start_count';
  const start = starts[0];
  if (start === undefined) return 'start_count';
  const walked = walkForward(start.id, forwardOut);
  if ('issue' in walked) return walked.issue;
  if (walked.order.length !== graph.nodes.length) return 'unreachable';
  const schedules = graph.nodes.filter((node) => node.type === 'schedule');
  const terminal = graph.nodes.find((node) => node.id === walked.order[walked.order.length - 1]);
  if (schedules.length === 0 || terminal?.type !== 'schedule') return 'schedule_missing';
  if (schedules.some((node) => (forwardOut.get(node.id) ?? []).length > 0)) return 'schedule_missing';
  const order = new Map(walked.order.map((id, index) => [id, index]));
  for (const node of graph.nodes) {
    const rejects = graph.edges.filter((edge) => edge.kind === 'reject' && edge.source === node.id);
    if (node.type !== 'human_approval') {
      if (node.config.rejectTargetId !== undefined || node.config.maxLoops !== undefined || rejects.length > 0) return 'reject_target';
      continue;
    }
    if (node.config.rejectTargetId === undefined) {
      if (rejects.length > 0 || node.config.maxLoops !== undefined) return 'reject_target';
      continue;
    }
    const targetIndex = order.get(node.config.rejectTargetId);
    const sourceIndex = order.get(node.id);
    if (
      rejects.length !== 1 ||
      rejects[0]?.target !== node.config.rejectTargetId ||
      targetIndex === undefined ||
      sourceIndex === undefined ||
      targetIndex >= sourceIndex
    ) {
      return 'reject_target';
    }
  }
  if (cycleMissesReject(nodeIds, graph.edges)) return 'unbounded_cycle';
  return null;
}

function withLoopCaps(graph: PersonaPipelineGraph): PersonaPipelineGraph {
  return {
    nodes: graph.nodes.map((node) => {
      if (node.type !== 'human_approval' || node.config.rejectTargetId === undefined || node.config.maxLoops !== undefined) {
        return node;
      }
      return { ...node, config: { ...node.config, maxLoops: PIPELINE_DEFAULT_MAX_LOOPS } };
    }),
    edges: graph.edges,
  };
}

function legacySingleSchedule(graph: PersonaPipelineGraph): boolean {
  if (graph.nodes.length !== 1 || graph.edges.length !== 0) return false;
  return graph.nodes[0]?.type === 'schedule';
}

export function parsePersonaPipelineGraph(value: unknown, allowLegacySingleSchedule = false): ParsedPipelineGraph {
  const json = JSON.stringify(value);
  if (json !== undefined && new TextEncoder().encode(json).length > PIPELINE_GRAPH_MAX_BYTES) {
    return graphError('invalid');
  }
  const parsed = PersonaPipelineGraphSchema.safeParse(value);
  if (!parsed.success) return zodIssue(parsed.error);
  if (allowLegacySingleSchedule && legacySingleSchedule(parsed.data)) {
    return { ok: true, value: withLoopCaps(parsed.data) };
  }
  const issue = structuralIssue(parsed.data);
  if (issue !== null) return graphError(issue);
  return { ok: true, value: withLoopCaps(parsed.data) };
}

function node(
  id: string,
  type: PipelineNodeType,
  x: number,
  y: number,
  botRole: string,
  extra: Partial<PipelineNodeConfig> = {},
): PipelineNode {
  return {
    id,
    type,
    position: { x, y },
    config: {
      botRole,
      tool: '',
      claimLeaseMinutes: PIPELINE_DEFAULT_CLAIM_LEASE_MINUTES,
      captions: false,
      ...extra,
    },
  };
}

function forward(source: string, target: string): PipelineEdge {
  return { id: `${source}-${target}`, source, target, kind: 'forward' };
}

export function defaultPersonaPipelineGraph(): PersonaPipelineGraph {
  const nodes = [
    node('ideas', 'ideas', 0, 40, 'Ideator'),
    node('approve-idea', 'human_approval', 460, 40, 'Human'),
    node('generate', 'generate', 920, 40, 'Generator'),
    node('edit', 'edit', 920, 310, 'Editor', { captions: true }),
    node('approve-cut', 'human_approval', 460, 310, 'Human', { rejectTargetId: 'edit', maxLoops: PIPELINE_DEFAULT_MAX_LOOPS }),
    node('schedule', 'schedule', 0, 310, 'Publisher'),
  ];
  const edges = [
    forward('ideas', 'approve-idea'),
    forward('approve-idea', 'generate'),
    forward('generate', 'edit'),
    forward('edit', 'approve-cut'),
    forward('approve-cut', 'schedule'),
    { id: 'approve-cut-edit-reject', source: 'approve-cut', target: 'edit', kind: 'reject' as const },
  ];
  const parsed = parsePersonaPipelineGraph({ nodes, edges });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

const PipelineItemSchema = z.object({
  id: z.string().uuid(),
  personaId: z.string().uuid(),
  pipelineId: z.string().uuid(),
  parentItemId: z.string().uuid().nullable(),
  pipelineVersion: z.number().int(),
  nodeId: z.string(),
  status: z.enum(PIPELINE_ITEM_STATUSES),
  claimExpiresAt: z.string().nullable(),
  claimToken: z.string().uuid().nullable(),
  loopCount: z.number().int(),
  rejectComments: z.array(z.unknown()),
  output: z.unknown().nullable(),
  createdAt: z.string(),
});

const nodeCounts = z.object({ ready: z.number().int().nonnegative(), claimed: z.number().int().nonnegative() });

const pipelineQueue = z.object({
  ready: z.number().int().nonnegative(),
  claimed: z.number().int().nonnegative(),
  oldestReadyAt: z.string().nullable(),
});

export const GetPersonaPipelineResponseSchema = z.object({
  success: z.literal(true),
  pipelineId: z.string().uuid().nullable().optional(),
  pipeline: PipelineSlugSchema,
  name: z.string(),
  isDefault: z.boolean(),
  version: z.number().int().nullable(),
  nodes: z.array(PipelineNodeSchema),
  edges: z.array(PipelineEdgeSchema),
  counts: z.record(z.string(), nodeCounts),
  queue: pipelineQueue,
});

export const SavePersonaPipelineResponseSchema = z.object({
  success: z.literal(true),
  pipelineId: z.string().uuid().nullable().optional(),
  pipeline: PipelineSlugSchema,
  name: z.string(),
  isDefault: z.boolean(),
  version: z.number().int(),
  nodes: z.array(PipelineNodeSchema),
  edges: z.array(PipelineEdgeSchema),
});

const PipelineItemResponseSchema = z.object({
  success: z.literal(true),
  item: PipelineItemSchema.nullable(),
});

export const getPersonaPipeline = defineEndpoint({
  method: 'GET',
  path: '/api/persona/pipeline',
  query: z.strictObject({ personaId: z.string().uuid(), pipeline: PipelineSlugSchema.optional() }),
  response: GetPersonaPipelineResponseSchema,
});

export const savePersonaPipeline = defineEndpoint({
  method: 'PUT',
  path: '/api/persona/pipeline',
  body: z.strictObject({
    personaId: z.string().uuid(),
    pipeline: PipelineSlugSchema.optional(),
    name: PipelineNameSchema.optional(),
    isDefault: z.boolean().optional(),
    nodes: z.array(PipelineNodeSchema),
    edges: z.array(PipelineEdgeSchema),
  }),
  response: SavePersonaPipelineResponseSchema,
});

export const enqueuePipelineItem = defineEndpoint({
  method: 'POST',
  path: '/api/pipeline/items',
  body: z
    .strictObject({
      personaId: z.string().uuid(),
      pipeline: PipelineSlugSchema.optional(),
      item: PipelinePayloadSchema.optional(),
      text: plainText(1, PIPELINE_OUTPUT_MAX).optional(),
    })
    .refine((value) => value.item === undefined || value.text === undefined, { message: 'send item or text, not both' }),
  response: PipelineItemResponseSchema,
});

export const claimPipelineItem = defineEndpoint({
  method: 'POST',
  path: '/api/pipeline/claim',
  body: z.strictObject({ personaId: z.string().uuid(), nodeId: nodeId, pipeline: PipelineSlugSchema.optional() }),
  response: PipelineItemResponseSchema,
});

export const submitPipelineItem = defineEndpoint({
  method: 'POST',
  path: '/api/pipeline/submit',
  body: z
    .strictObject({
      itemId: z.string().uuid(),
      claimToken: z.string().uuid(),
      items: PipelinePayloadListSchema.optional(),
      text: plainText(1, PIPELINE_OUTPUT_MAX).optional(),
    })
    .refine((value) => (value.items === undefined) !== (value.text === undefined), { message: 'send items or text, not both' }),
  response: PipelineItemResponseSchema,
});

