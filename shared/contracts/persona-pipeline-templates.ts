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

export const PIPELINE_TEMPLATE_SLUGS = ['default'] as const;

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

function rosterFor(graph: PersonaPipelineGraph): PipelineRosterEntry[] {
  const entries: PipelineRosterEntry[] = [];
  for (const node of graph.nodes) {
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

function buildTemplate(slug: PipelineTemplateSlug, name: string, description: string): PipelineTemplate {
  const graph = defaultPersonaPipelineGraph();
  return PipelineTemplateSchema.parse({
    slug,
    name,
    description,
    graph,
    roles: rosterFor(graph),
  });
}

export const PIPELINE_TEMPLATES: Readonly<Record<PipelineTemplateSlug, PipelineTemplate>> = deepFreeze({
  default: buildTemplate('default', 'Default pipeline', 'Ideation, generation, editing, scheduling'),
});

interface StructuralNode {
  id: string;
  type: string;
  botRole: string;
  captions: boolean;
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
