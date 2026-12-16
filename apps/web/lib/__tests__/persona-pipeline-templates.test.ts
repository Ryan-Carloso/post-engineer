import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { findRepoRoot } from '@/test/repo-root';
import type { PersonaPipelineGraph, PipelineNode } from '@/lib/contracts/persona-pipeline';

const root = findRepoRoot(import.meta.url);
const shared = async (name: string) =>
  import(pathToFileURL(join(root, 'shared/contracts', name)).href) as Promise<Record<string, unknown>>;

const pipeline = (await shared('persona-pipeline.ts')) as never;
const templates = (await shared('persona-pipeline-templates.ts')) as never;
const prompts = (await shared('prompts.ts')) as never;
const personas = (await shared('personas.ts')) as never;

type Pipeline = typeof import('@/lib/contracts/persona-pipeline');
type Templates = typeof import('@/lib/contracts/persona-pipeline-templates');
type Prompts = typeof import('@/lib/contracts/prompts');
type Personas = typeof import('@/lib/contracts/personas');

const P = pipeline as unknown as Pipeline;
const T = templates as unknown as Templates;
const PR = prompts as unknown as Prompts;
const PE = personas as unknown as Personas;

function mutatedGraph(mutate: (graph: PersonaPipelineGraph) => void): unknown {
  const graph = structuredClone(P.defaultPersonaPipelineGraph());
  mutate(graph);
  return graph;
}

describe('persona-pipeline barrel export parity', () => {
  it('keeps every pre-existing public export and adds the new ones', () => {
    expect(Object.keys(P).sort()).toEqual(
      [
        'GetPersonaPipelineResponseSchema',
        'NODE_ID',
        'PIPELINE_BODY_MAX_BYTES',
        'PIPELINE_DEFAULT_CLAIM_LEASE_MINUTES',
        'PIPELINE_DEFAULT_MAX_LOOPS',
        'PIPELINE_DEFAULT_SLUG',
        'PIPELINE_GRAPH_MAX_BYTES',
        'PIPELINE_ITEM_STATUSES',
        'PIPELINE_NODE_TYPES',
        'PersonaPipelineGraphSchema',
        'PipelineEdgeSchema',
        'PipelineNameSchema',
        'PipelineNodeConfigSchema',
        'PipelineNodeSchema',
        'PipelinePayloadListSchema',
        'PipelinePayloadSchema',
        'PipelineRejectCommentSchema',
        'PipelineRoutineSchema',
        'PipelineSlugSchema',
        'PipelineTemplateRoleSummarySchema',
        'PipelineTemplateSummarySchema',
        'SavePersonaPipelineResponseSchema',
        'claimPipelineItem',
        'defaultPersonaPipelineGraph',
        'enqueuePipelineItem',
        'getPersonaPipeline',
        'parsePersonaPipelineGraph',
        'savePersonaPipeline',
        'submitPipelineItem',
      ].sort(),
    );
    expect(P.PipelineRoutineSchema).toBeDefined();
    expect(P.PipelineNodeConfigSchema).toBeDefined();
    expect(P.PersonaPipelineGraphSchema).toBeDefined();
    expect(P.PipelineTemplateSummarySchema).toBeDefined();
    expect(P.PersonaPipelineGraphSchema.parse(P.defaultPersonaPipelineGraph())).toBeDefined();
  });

  it('parses GET/PUT bodies without template (older deploys)', () => {
    const getBody = {
      success: true,
      pipeline: 'default',
      name: 'Pipeline',
      isDefault: true,
      version: 1,
      nodes: [],
      edges: [],
      counts: {},
      queue: { ready: 0, claimed: 0, oldestReadyAt: null },
    };
    expect(P.GetPersonaPipelineResponseSchema.parse(getBody).success).toBe(true);
    const saveBody = { success: true, pipeline: 'default', name: 'Pipeline', isDefault: true, version: 1, nodes: [], edges: [] };
    expect(P.SavePersonaPipelineResponseSchema.parse(saveBody).success).toBe(true);
    expect(
      P.GetPersonaPipelineResponseSchema.parse({ ...getBody, template: null }).template,
    ).toBeNull();
  });
});

describe('PIPELINE_TEMPLATES catalog', () => {
  it('has exact slugs, names and descriptions', () => {
    expect(T.PIPELINE_TEMPLATE_SLUGS).toEqual(['default', 'auto', 'review-first']);
    expect(Object.keys(T.PIPELINE_TEMPLATES).sort()).toEqual(['auto', 'default', 'review-first']);
    expect(T.PIPELINE_TEMPLATES.default.name).toBe('Default pipeline');
    expect(T.PIPELINE_TEMPLATES.auto.name).toBe('Auto');
    expect(T.PIPELINE_TEMPLATES['review-first'].name).toBe('Review first');
    expect(T.PIPELINE_TEMPLATES.default.description).toBe(
      'Ideation, idea approval gate, generation, edit approval gate, scheduling',
    );
    expect(T.PIPELINE_TEMPLATES.auto.description).toBe('No human gates: idea, generate, edit, schedule');
    expect(T.PIPELINE_TEMPLATES['review-first'].description).toBe(
      'Approve the idea before generation spend, then generate, edit and schedule',
    );
    expect(Object.isFrozen(T.PIPELINE_TEMPLATES)).toBe(true);
  });

  it('default graph deep-equals defaultPersonaPipelineGraph()', () => {
    expect(T.PIPELINE_TEMPLATES.default.graph).toEqual(P.defaultPersonaPipelineGraph());
  });

  it('auto and review-first have exact node/edge sets and parse', () => {
    const auto = T.PIPELINE_TEMPLATES.auto.graph;
    expect(auto.nodes.map((n) => n.id)).toEqual(['ideas', 'generate', 'edit', 'schedule']);
    expect(auto.edges.map((e) => `${e.source}->${e.target}:${e.kind}`).sort()).toEqual([
      'edit->schedule:forward',
      'generate->edit:forward',
      'ideas->generate:forward',
    ]);
    expect(auto.edges.map((e) => e.id).sort()).toEqual(['edit-schedule', 'generate-edit', 'ideas-generate']);
    expect(P.parsePersonaPipelineGraph(auto).ok).toBe(true);

    const reviewFirst = T.PIPELINE_TEMPLATES['review-first'].graph;
    expect(reviewFirst.nodes.map((n) => n.id)).toEqual(['ideas', 'approve-idea', 'generate', 'edit', 'schedule']);
    expect(reviewFirst.edges.map((e) => `${e.source}->${e.target}:${e.kind}`).sort()).toEqual([
      'approve-idea->generate:forward',
      'edit->schedule:forward',
      'generate->edit:forward',
      'ideas->approve-idea:forward',
    ]);
    expect(P.parsePersonaPipelineGraph(reviewFirst).ok).toBe(true);
  });

  it('roster covers every non-gate node with exact roles and kinds', () => {
    for (const slug of T.PIPELINE_TEMPLATE_SLUGS) {
      const template = T.PIPELINE_TEMPLATES[slug];
      const expectedNodes = template.graph.nodes.filter((n) => n.type !== 'human_approval').map((n) => n.id);
      expect(template.roles.map((r) => r.nodeId)).toEqual(expectedNodes);
      for (const role of template.roles) {
        expect(PR.PROMPT_KINDS).toContain(role.suggestedPromptKind);
        expect(role.routine).toEqual({ kind: 'queue' });
        expect(role.instructions).toBe(`setupRecipe.roleInstructions.${role.role}`);
      }
    }
    expect(T.ROLE_DEFINITIONS.Ideator?.suggestedPromptKind).toBe('script');
    expect(T.ROLE_DEFINITIONS.Generator?.suggestedPromptKind).toBe('video');
    expect(T.ROLE_DEFINITIONS.Editor?.suggestedPromptKind).toBe('video');
    expect(T.ROLE_DEFINITIONS.Publisher?.suggestedPromptKind).toBe('general');
    expect(Object.keys(T.ROLE_DEFINITIONS).sort()).toEqual(['Editor', 'Generator', 'Ideator', 'Publisher']);
  });

  it('fallback map is case-insensitive with general for unknown roles', () => {
    expect(T.promptKindForBotRole('Ideator')).toBe('script');
    expect(T.promptKindForBotRole('SCRIPTWRITER')).toBe('script');
    expect(T.promptKindForBotRole(' generator ')).toBe('video');
    expect(T.promptKindForBotRole('Editor')).toBe('video');
    expect(T.promptKindForBotRole('publisher')).toBe('general');
    expect(T.promptKindForBotRole('SomeoneElse')).toBe('general');
    expect(T.promptKindForBotRole('')).toBe('general');
  });

  it('deriveTemplateGraph bridges a removed chain and throws on a branch', () => {
    const base = P.defaultPersonaPipelineGraph();
    const derived = T.deriveTemplateGraph(base, ['approve-idea', 'generate']);
    expect(derived.nodes.map((n) => n.id)).toEqual(['ideas', 'edit', 'approve-cut', 'schedule']);
    expect(derived.edges.some((e) => e.id === 'ideas-edit' && e.source === 'ideas' && e.target === 'edit')).toBe(true);

    const branched = structuredClone(base);
    const extra = branched.nodes.find((n: PipelineNode) => n.id === 'schedule');
    if (extra === undefined) throw new Error('missing schedule');
    branched.nodes.push({ ...structuredClone(extra), id: 'schedule-2' });
    branched.edges.push({ id: 'edit-schedule-2', source: 'edit', target: 'schedule-2', kind: 'forward' });
    expect(() => T.deriveTemplateGraph(branched, ['approve-cut'])).toThrow();
  });
});

describe('matchPipelineTemplate', () => {
  it('matches each catalog graph to its slug', () => {
    for (const slug of T.PIPELINE_TEMPLATE_SLUGS) {
      expect(T.matchPipelineTemplate(T.PIPELINE_TEMPLATES[slug].graph)).toBe(slug);
    }
  });

  it('ignores position, size, label, edge id, instructions, routine, lease and tool edits', () => {
    const moved = mutatedGraph((graph) => {
      for (const node of graph.nodes) {
        node.position = { x: 5000, y: -3000 };
        node.size = { width: 400, height: 300 };
        node.config.instructions = 'custom instructions';
        node.config.routine = { kind: 'daily', at: '09:30' };
        node.config.claimLeaseMinutes = 60;
        node.config.tool = 'some-tool';
        if (node.type === 'custom') node.config.label = 'label';
      }
      const ideas = graph.nodes.find((n: PipelineNode) => n.id === 'ideas');
      if (ideas !== undefined) ideas.config.label = 'Ideas label';
      for (const edge of graph.edges) edge.id = `renamed-${edge.id}`;
    });
    expect(T.matchPipelineTemplate(moved)).toBe('default');
  });

  it('returns null on structural config change', () => {
    const changed = mutatedGraph((graph) => {
      const edit = graph.nodes.find((n: PipelineNode) => n.id === 'edit');
      if (edit !== undefined) edit.config.captions = false;
    });
    expect(T.matchPipelineTemplate(changed)).toBeNull();

    const roleChanged = mutatedGraph((graph) => {
      const ideas = graph.nodes.find((n: PipelineNode) => n.id === 'ideas');
      if (ideas !== undefined) ideas.config.botRole = 'Writer';
    });
    expect(T.matchPipelineTemplate(roleChanged)).toBeNull();
    expect(T.matchPipelineTemplate({ nodes: [], edges: [] })).toBeNull();
    expect(T.matchPipelineTemplate(null)).toBeNull();
  });

  it('matches legacy graphs missing maxLoops', () => {
    const legacy = mutatedGraph((graph) => {
      for (const node of graph.nodes) delete node.config.maxLoops;
    });
    expect(T.matchPipelineTemplate(legacy)).toBe('default');
  });

  it('matches a migration-134-style saved graph (different positions) to default', () => {
    const migration134 = {
      nodes: [
        { id: 'ideas', type: 'ideas', position: { x: 0, y: 40 }, config: { botRole: 'Ideator', tool: '', claimLeaseMinutes: 15, captions: false } },
        { id: 'approve-idea', type: 'human_approval', position: { x: 280, y: 40 }, config: { botRole: 'Human', tool: '', claimLeaseMinutes: 15, captions: false } },
        { id: 'generate', type: 'generate', position: { x: 560, y: 40 }, config: { botRole: 'Generator', tool: '', claimLeaseMinutes: 15, captions: false } },
        { id: 'edit', type: 'edit', position: { x: 40, y: 220 }, config: { botRole: 'Editor', tool: '', claimLeaseMinutes: 15, captions: true } },
        { id: 'approve-cut', type: 'human_approval', position: { x: 320, y: 220 }, config: { botRole: 'Human', tool: '', claimLeaseMinutes: 15, captions: false, rejectTargetId: 'edit', maxLoops: 3 } },
        { id: 'schedule', type: 'schedule', position: { x: 600, y: 220 }, config: { botRole: 'Publisher', tool: '', claimLeaseMinutes: 15, captions: false } },
      ],
      edges: [
        { id: 'ideas-approve-idea', source: 'ideas', target: 'approve-idea', kind: 'forward' },
        { id: 'approve-idea-generate', source: 'approve-idea', target: 'generate', kind: 'forward' },
        { id: 'generate-edit', source: 'generate', target: 'edit', kind: 'forward' },
        { id: 'edit-approve-cut', source: 'edit', target: 'approve-cut', kind: 'forward' },
        { id: 'approve-cut-schedule', source: 'approve-cut', target: 'schedule', kind: 'forward' },
        { id: 'approve-cut-edit-reject', source: 'approve-cut', target: 'edit', kind: 'reject' },
      ],
    };
    expect(T.matchPipelineTemplate(migration134)).toBe('default');
  });
});

describe('prompt kinds', () => {
  it('exports the closed kind set and legacy adapter without schema defaults', () => {
    expect(PR.PROMPT_KINDS).toEqual(['script', 'video', 'image', 'general']);
    expect(PR.PromptKindSchema.parse('video')).toBe('video');
    expect(PR.legacyPromptKind(undefined)).toBe('general');
    expect(PR.legacyPromptKind('script')).toBe('script');
    expect(PR.legacyPromptKind('bogus')).toBe('general');
    expect(PR.legacyPromptKind(null)).toBe('general');
    const summary = PR.PromptSummarySchema.parse({ slug: 's', title: 't', source: 'own', visibility: 'private', verified: true });
    expect(PR.legacyPromptKind(summary.kind)).toBe('general');
    expect(PR.PromptDetailSchema.parse({ ...summary, prompt: 'p', body: 'b', versionId: '11111111-1111-4111-8111-111111111111', version: 1, kind: 'image' }).kind).toBe('image');
    expect(PR.PromptVersionSummarySchema.parse({ versionId: '11111111-1111-4111-8111-111111111111', version: 1, title: 't', createdAt: 'now', preview: 'p', previewTruncated: false, bodyLength: 3, current: true }).kind).toBeUndefined();
    expect(PR.PromptVersionDetailSchema.parse({ versionId: '11111111-1111-4111-8111-111111111111', version: 1, title: 't', createdAt: 'now', body: 'b', current: true }).kind).toBeUndefined();
  });

  it('accepts kind on list query and create/update bodies, and parses legacy bodies without kind', () => {
    expect(PR.ListPromptsQuerySchema.parse({ kind: 'script' }).kind).toBe('script');
    expect(PR.ListPromptsQuerySchema.parse({}).kind).toBeUndefined();
    const created = PR.CreateUserPromptBodySchema.parse({ title: 't', prompt: 'p' });
    expect(PR.legacyPromptKind(created.kind)).toBe('general');
    expect(PR.CreateUserPromptBodySchema.parse({ title: 't', prompt: 'p', kind: 'video' }).kind).toBe('video');
    expect(PR.UpdateUserPromptBodySchema.parse({ kind: 'image' }).kind).toBe('image');
    expect(() => PR.ListPromptsQuerySchema.parse({ kind: 'bogus' })).toThrow();
  });
});

describe('persona create pipelineTemplate', () => {
  it('accepts catalog slugs optionally and rejects unknown slugs', () => {
    expect(PE.CreatePersonaBodySchema.parse({ name: 'x' }).pipelineTemplate).toBeUndefined();
    expect(PE.CreatePersonaBodySchema.parse({ name: 'x', pipelineTemplate: 'auto' }).pipelineTemplate).toBe('auto');
    expect(() => PE.CreatePersonaBodySchema.parse({ name: 'x', pipelineTemplate: 'bogus' })).toThrow();
  });
});
