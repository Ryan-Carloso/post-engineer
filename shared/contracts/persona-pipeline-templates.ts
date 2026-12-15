import { z } from 'zod';

import {
  PersonaPipelineGraphSchema,
  PipelineRoutineSchema,
  parsePersonaPipelineGraph,
  type PersonaPipelineGraph,
  type PipelineNode,
} from './persona-pipeline.js';
import { defaultPersonaPipelineGraph } from './persona-pipeline-default.js';
import { PromptKindSchema, type PromptKind } from './prompts.js';

export const PIPELINE_TEMPLATE_SLUGS = ['default', 'auto', 'review-first'] as const;

export type PipelineTemplateSlug = (typeof PIPELINE_TEMPLATE_SLUGS)[number];

export const PipelineTemplateSlugSchema = z.enum(PIPELINE_TEMPLATE_SLUGS);

export function legacyPipelineTemplate(value: unknown): PipelineTemplateSlug {
  return typeof value === 'string' && (PIPELINE_TEMPLATE_SLUGS as readonly string[]).includes(value)
    ? (value as PipelineTemplateSlug)
    : 'default';
}

const PipelineRosterEntrySchema = z.strictObject({
  nodeId: z.string(),
  role: z.string(),
  instructions: z.string(),
  routine: PipelineRoutineSchema,
  suggestedPromptKind: PromptKindSchema,
});

export type PipelineRosterEntry = z.infer<typeof PipelineRosterEntrySchema>;

export type PipelineRoleDefinition = Omit<PipelineRosterEntry, 'nodeId'>;

const PipelineTemplateSchema = z.strictObject({
  slug: PipelineTemplateSlugSchema,
  name: z.string(),
  description: z.string(),
  graph: PersonaPipelineGraphSchema,
  roles: z.array(PipelineRosterEntrySchema),
});

export type PipelineTemplate = z.infer<typeof PipelineTemplateSchema>;

function roleDefinition(
  role: string,
  suggestedPromptKind: PromptKind,
): PipelineRoleDefinition {
  return {
    role,
    instructions: `setupRecipe.roleInstructions.${role}`,
    routine: { kind: 'queue' },
    suggestedPromptKind,
  };
}

export const ROLE_DEFINITIONS: Readonly<Record<string, PipelineRoleDefinition>> = Object.freeze({
  Ideator: roleDefinition('Ideator', 'script'),
  Generator: roleDefinition('Generator', 'video'),
  Editor: roleDefinition('Editor', 'video'),
  Publisher: roleDefinition('Publisher', 'general'),
});

const ROLE_PROMPT_KIND_FALLBACK: Readonly<Record<string, PromptKind>> = Object.freeze({
  ideator: 'script',
  scriptwriter: 'script',
  generator: 'video',
  editor: 'video',
  publisher: 'general',
});

export function promptKindForBotRole(botRole: string): PromptKind {
  const kind = ROLE_PROMPT_KIND_FALLBACK[botRole.trim().toLowerCase()];
  return kind === undefined ? 'general' : kind;
}

export function deriveTemplateGraph(
  graph: PersonaPipelineGraph,
  removeNodeIds: readonly string[],
): PersonaPipelineGraph {
  const removed = new Set(removeNodeIds);
  const forwardIn = (id: string) => graph.edges.filter((e) => e.kind === 'forward' && e.target === id);
  const forwardOut = (id: string) => graph.edges.filter((e) => e.kind === 'forward' && e.source === id);

  function resolvePredecessor(id: string): string {
    let current = id;
    const seen = new Set<string>([current]);
    for (;;) {
      const incoming = forwardIn(current);
      if (incoming.length !== 1) {
        throw new Error(`deriveTemplateGraph: node ${id} has ${incoming.length} forward incoming edges (need exactly 1)`);
      }
      const source = incoming[0]?.source;
      if (source === undefined) throw new Error(`deriveTemplateGraph: node ${id} predecessor missing`);
      if (!removed.has(source)) return source;
      if (seen.has(source)) throw new Error(`deriveTemplateGraph: forward cycle through ${id}`);
      seen.add(source);
      current = source;
    }
  }

  function resolveSuccessor(id: string): string {
    let current = id;
    const seen = new Set<string>([current]);
    for (;;) {
      const outgoing = forwardOut(current);
      if (outgoing.length !== 1) {
        throw new Error(`deriveTemplateGraph: node ${id} has ${outgoing.length} forward outgoing edges (need exactly 1)`);
      }
      const target = outgoing[0]?.target;
      if (target === undefined) throw new Error(`deriveTemplateGraph: node ${id} successor missing`);
      if (!removed.has(target)) return target;
      if (seen.has(target)) throw new Error(`deriveTemplateGraph: forward cycle through ${id}`);
      seen.add(target);
      current = target;
    }
  }

  const bridges: PersonaPipelineGraph['edges'] = [];
  const bridgeIds = new Set<string>();
  for (const node of graph.nodes) {
    if (!removed.has(node.id)) continue;
    const pred = resolvePredecessor(node.id);
    const succ = resolveSuccessor(node.id);
    const id = `${pred}-${succ}`;
    if (bridgeIds.has(id)) continue;
    bridgeIds.add(id);
    bridges.push({ id, source: pred, target: succ, kind: 'forward' });
  }

  const nodes = graph.nodes.filter((n) => !removed.has(n.id));
  const edges = [
    ...graph.edges.filter((e) => !removed.has(e.source) && !removed.has(e.target)),
    ...bridges,
  ];
  const parsed = parsePersonaPipelineGraph({ nodes, edges });
  if (!parsed.ok) throw new Error(`deriveTemplateGraph: derived graph invalid: ${parsed.error}`);
  return parsed.value;
}

function rosterFor(graph: PersonaPipelineGraph): PipelineRosterEntry[] {
  const entries: PipelineRosterEntry[] = [];
  for (const node of graph.nodes) {
    if (node.type === 'human_approval') continue;
    const definition = ROLE_DEFINITIONS[node.config.botRole];
    if (definition === undefined) {
      throw new Error(`persona-pipeline-templates: no role definition for botRole ${node.config.botRole} (${node.id})`);
    }
    entries.push({ nodeId: node.id, ...definition });
  }
  return entries;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

const baseGraph = defaultPersonaPipelineGraph();

function buildTemplate(
  slug: PipelineTemplateSlug,
  name: string,
  description: string,
  removeNodeIds: readonly string[],
): PipelineTemplate {
  const graph = removeNodeIds.length === 0 ? baseGraph : deriveTemplateGraph(baseGraph, removeNodeIds);
  const parsed = parsePersonaPipelineGraph(graph);
  if (!parsed.ok) throw new Error(`persona-pipeline-templates: template ${slug} invalid: ${parsed.error}`);
  return PipelineTemplateSchema.parse({
    slug,
    name,
    description,
    graph: parsed.value,
    roles: rosterFor(parsed.value),
  });
}

export const PIPELINE_TEMPLATES: Readonly<Record<PipelineTemplateSlug, PipelineTemplate>> = deepFreeze({
  default: buildTemplate(
    'default',
    'Default pipeline',
    'Ideation, idea approval gate, generation, edit approval gate, scheduling',
    [],
  ),
  auto: buildTemplate(
    'auto',
    'Auto',
    'No human gates: idea, generate, edit, schedule',
    ['approve-idea', 'approve-cut'],
  ),
  'review-first': buildTemplate(
    'review-first',
    'Review first',
    'Approve the idea before generation spend, then generate, edit and schedule',
    ['approve-cut'],
  ),
});

interface StructuralNode {
  id: string;
  type: string;
  botRole: string;
  captions: boolean;
  rejectTargetId: string | null;
  maxLoops: number | null;
}

interface StructuralEdge {
  source: string;
  target: string;
  kind: string;
}

function structuralForm(graph: PersonaPipelineGraph): string {
  const nodes: StructuralNode[] = graph.nodes
    .map((node: PipelineNode) => ({
      id: node.id,
      type: node.type,
      botRole: node.config.botRole,
      captions: node.config.captions,
      rejectTargetId: node.config.rejectTargetId ?? null,
      maxLoops: node.config.maxLoops ?? null,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const edges: StructuralEdge[] = graph.edges
    .map((edge) => ({ source: edge.source, target: edge.target, kind: edge.kind }))
    .sort((a, b) => `${a.source}->${a.target}:${a.kind}`.localeCompare(`${b.source}->${b.target}:${b.kind}`));
  return JSON.stringify({ nodes, edges });
}

const STRUCTURAL_FORMS = new Map<PipelineTemplateSlug, string>(
  PIPELINE_TEMPLATE_SLUGS.map((slug) => [slug, structuralForm(PIPELINE_TEMPLATES[slug].graph)]),
);

export function matchPipelineTemplate(graph: unknown): PipelineTemplateSlug | null {
  const parsed = parsePersonaPipelineGraph(graph);
  if (!parsed.ok) return null;
  const form = structuralForm(parsed.value);
  for (const slug of PIPELINE_TEMPLATE_SLUGS) {
    if (STRUCTURAL_FORMS.get(slug) === form) return slug;
  }
  return null;
}
