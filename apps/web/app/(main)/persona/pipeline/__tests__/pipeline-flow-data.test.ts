import { describe, expect, it, vi } from 'vitest';
import {
  defaultPersonaPipelineGraph,
  parsePersonaPipelineGraph,
  type PersonaPipelineGraph,
  type PipelineNode,
  type PipelineNodeType,
} from '@/lib/contracts/persona-pipeline';

type PipelineEdge = PersonaPipelineGraph['edges'][number];
type PipelineNodeConfig = PipelineNode['config'];
import type { PipelineGateItem } from '@/lib/pipeline-item-view';
import { buildPipelineFlowEdges, buildPipelineFlowNodes } from '../pipeline-flow-data';
import type { TranslationKey } from '@/lib/i18n';

const templates: Partial<Record<TranslationKey, string>> = {
  'personaPipeline.edgeRatio': '{entered} de {total}',
  'personaPipeline.edgeUpload': 'sobe o vídeo',
  'personaPipeline.edgeReviewQueue': '{count} p/ revisão',
  'personaPipeline.enterCount': '{count} entram',
  'personaPipeline.flowDirect': 'flui →',
  'personaPipeline.gateSummaryWaiting': '{count} aguardando decisão',
  'personaPipeline.gateRejectHint': '✓ segue · ✕ apaga',
  'personaPipeline.routineQueue': 'na fila',
  'personaPipeline.routineDaily': 'diária {time}',
  'personaPipeline.ready': '{count} prontos',
  'personaPipeline.claimed': '{count} em curso',
  'personaPipeline.gate': 'gate',
  'personaPipeline.gateApprove': 'aprovar',
  'personaPipeline.gateApproveSchedule': 'aprovar · agendar',
  'personaPipeline.external': 'externo',
  'personaPipeline.removeNode': 'remover',
  'personaPipeline.addBefore': 'antes',
  'personaPipeline.addAfter': 'depois',
};

function t(key: TranslationKey, vars?: Record<string, string | number>): string {
  const template = templates[key];
  if (template === undefined) return key;
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = vars?.[name];
    return value === undefined ? '' : String(value);
  });
}

function gateItem(overrides: Partial<PipelineGateItem>): PipelineGateItem {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    personaId: '22222222-2222-4222-8222-222222222222',
    pipelineId: '33333333-3333-4333-8333-333333333333',
    pipelineSlug: 'default',
    parentItemId: null,
    pipelineVersion: 1,
    nodeId: 'approve-cut',
    status: 'ready',
    claimExpiresAt: null,
    claimToken: null,
    loopCount: 0,
    rejectComments: [],
    output: { text: 'Rotina de sono em 3 passos' },
    createdAt: '2026-01-01T00:00:00.000Z',
    nodeLabel: 'gate',
    overdue: false,
    ...overrides,
  };
}

function edgeLabels(counts: Record<string, { ready: number; claimed: number }>): Record<string, string | undefined> {
  const graph = defaultPersonaPipelineGraph();
  const labels: Record<string, string | undefined> = {};
  for (const edge of buildPipelineFlowEdges(graph, counts, t)) {
    labels[edge.id] = edge.data?.label as string | undefined;
  }
  return labels;
}

function flowNodes(
  counts: Record<string, { ready: number; claimed: number }>,
  gateItems: readonly PipelineGateItem[],
) {
  return buildPipelineFlowNodes({
    graph: defaultPersonaPipelineGraph(),
    personaId: '22222222-2222-4222-8222-222222222222',
    pipelineSlug: 'default',
    counts,
    gateItems,
    selectedId: null,
    pending: false,
    t,
    hasPrevious: () => true,
    onRemove: () => undefined,
    onAddBefore: () => undefined,
    onAddAfter: () => undefined,
  });
}

describe('buildPipelineFlowEdges', () => {
  it('keeps the plain enter count when the target step has no queue of its own', () => {
    const labels = edgeLabels({ ideas: { ready: 5, claimed: 0 } });
    expect(labels['ideas-approve-idea']).toBe('5 entram');
    expect(labels['approve-idea-generate']).toBeUndefined();
  });

  it('adds the ratio pill on the edge leaving ideas only when both steps count items', () => {
    const labels = edgeLabels({ ideas: { ready: 10, claimed: 0 }, 'approve-idea': { ready: 3, claimed: 0 } });
    expect(labels['ideas-approve-idea']).toBe('3 de 10');
  });

  it('labels the edge leaving the generation step with the upload action', () => {
    const labels = edgeLabels({ generate: { ready: 4, claimed: 1 } });
    expect(labels['generate-edit']).toBe('sobe o vídeo');
  });

  it('labels the edge entering the review step with its queue count on a graph that parses', () => {
    const graph = defaultPersonaPipelineGraph();
    const withoutScheduleEdge = graph.edges.filter((edge) => edge.id !== 'approve-cut-schedule');
    const withReview = {
      ...graph,
      nodes: [...graph.nodes, { ...graph.nodes[graph.nodes.length - 1], id: 'review', type: 'review' as PipelineNodeType, position: { x: 880, y: 220 } }],
      edges: [
        ...withoutScheduleEdge,
        { id: 'approve-cut-review', source: 'approve-cut', target: 'review', kind: 'forward' as const },
        { id: 'review-schedule', source: 'review', target: 'schedule', kind: 'forward' as const },
      ],
    };
    expect(parsePersonaPipelineGraph(withReview).ok).toBe(true);
    const edges = buildPipelineFlowEdges(withReview, { review: { ready: 2, claimed: 0 } }, t);
    expect(edges.find((entry) => entry.id === 'approve-cut-review')?.data?.label).toBe('2 p/ revisão');
  });
});

describe('buildPipelineFlowNodes', () => {
  it('lists the parked gate items as pending without judging earlier reject comments', () => {
    const nodes = flowNodes({}, [
      gateItem({ id: 'aaaaaaaa-1111-4111-8111-111111111111', output: { text: 'Rotina de sono em 3 passos' } }),
      gateItem({ id: 'aaaaaaaa-2222-4222-8222-222222222222', output: { text: 'Café da manhã proteico' }, rejectComments: [{ comment: 'varia o ângulo' }] }),
    ]);
    const gate = nodes.find((node) => node.id === 'approve-cut');
    expect(gate?.data.gateLines).toEqual([
      { key: 'aaaaaaaa-1111-4111-8111-111111111111', text: 'Rotina de sono em 3 passos', mark: 'check' },
      { key: 'aaaaaaaa-2222-4222-8222-222222222222', text: 'Café da manhã proteico', mark: 'check' },
    ]);
    expect(gate?.data.gateSummary).toBe('2 aguardando decisão');
    expect(gate?.data.gateRejectHint).toBe('✓ segue · ✕ apaga');
  });

  it('caps the parked lines but counts every parked item', () => {
    const items = [1, 2, 3, 4].map((index) => gateItem({
      id: `aaaaaaaa-000${index}-4111-8111-111111111111`,
      output: { text: `Item ${index}` },
    }));
    const gate = flowNodes({}, items).find((node) => node.id === 'approve-cut');
    expect(gate?.data.gateLines).toHaveLength(3);
    expect(gate?.data.gateSummary).toBe('4 aguardando decisão');
  });

  it('counts items with earlier reject comments past the line cap as pending', () => {
    const items = [1, 2, 3, 4, 5].map((index) => gateItem({
      id: `aaaaaaaa-000${index}-4111-8111-111111111111`,
      output: { text: `Item ${index}` },
      rejectComments: index > 3 ? [{ comment: 'não' }] : [],
    }));
    const gate = flowNodes({}, items).find((node) => node.id === 'approve-cut');
    expect(gate?.data.gateLines).toHaveLength(3);
    expect(gate?.data.gateLines?.every((line) => line.mark === 'check')).toBe(true);
    expect(gate?.data.gateSummary).toBe('5 aguardando decisão');
  });

  it('leaves the gate without lines when nothing is parked there', () => {
    const gate = flowNodes({ 'approve-cut': { ready: 0, claimed: 0 } }, []).find((node) => node.id === 'approve-cut');
    expect(gate?.data.gateLines).toBeUndefined();
    expect(gate?.data.gateSummary).toBeUndefined();
    expect(gate?.data.gateRejectHint).toBe('✓ segue · ✕ apaga');
  });

  it('counts parked items without readable text in the gate summary', () => {
    const gate = flowNodes({}, [gateItem({ output: {} })]).find((node) => node.id === 'approve-cut');
    expect(gate?.data.gateLines).toBeUndefined();
    expect(gate?.data.gateSummary).toBe('1 aguardando decisão');
  });
});

function makeNode(
  id: string,
  type: PipelineNodeType,
  x: number,
  y: number,
  extra: Partial<PipelineNodeConfig> = {},
  size?: PipelineNode['size'],
): PipelineNode {
  return {
    id,
    type,
    position: { x, y },
    ...(size === undefined ? {} : { size }),
    config: { botRole: 'Bot', tool: '', claimLeaseMinutes: 15, captions: false, ...extra },
  };
}

function makeGraph(nodes: PipelineNode[], edges: PipelineEdge[]): PersonaPipelineGraph {
  return { nodes, edges };
}

function fwd(source: string, target: string): PipelineEdge {
  return { id: `${source}-${target}`, source, target, kind: 'forward' };
}

interface FlowOverrides {
  counts?: Record<string, { ready: number; claimed: number }>;
  gateItems?: readonly PipelineGateItem[];
  selectedId?: string | null;
  pending?: boolean;
  hasPrevious?: (id: string) => boolean;
  onRemove?: (id: string) => void;
  onAddBefore?: (id: string, type: PipelineNodeType) => void;
  onAddAfter?: (id: string, type: PipelineNodeType) => void;
  onResize?: (id: string, size: { width: number; height: number }) => void;
}

function nodesIn(graph: PersonaPipelineGraph, overrides: FlowOverrides = {}) {
  return buildPipelineFlowNodes({
    graph,
    personaId: '22222222-2222-4222-8222-222222222222',
    pipelineSlug: 'default',
    counts: overrides.counts ?? {},
    gateItems: overrides.gateItems ?? [],
    selectedId: overrides.selectedId ?? null,
    pending: overrides.pending ?? false,
    t,
    hasPrevious: overrides.hasPrevious ?? (() => true),
    onRemove: overrides.onRemove ?? (() => undefined),
    onAddBefore: overrides.onAddBefore ?? (() => undefined),
    onAddAfter: overrides.onAddAfter ?? (() => undefined),
    ...(overrides.onResize === undefined ? {} : { onResize: overrides.onResize }),
  });
}

function dataOf(nodes: ReturnType<typeof nodesIn>, id: string) {
  const found = nodes.find((node) => node.id === id);
  if (found === undefined) throw new Error(`missing node ${id}`);
  return found.data;
}

describe('routine labels', () => {
  it('renders queue, daily and missing routines distinctly', () => {
    const graph = makeGraph([
      makeNode('q', 'ideas', 0, 0, { routine: { kind: 'queue' } }),
      makeNode('d', 'ideas', 400, 0, { routine: { kind: 'daily', at: '09:30' } }),
      makeNode('n', 'ideas', 800, 0),
    ], []);
    const nodes = nodesIn(graph);
    expect(dataOf(nodes, 'q').routineLabel).toBe('na fila');
    expect(dataOf(nodes, 'd').routineLabel).toBe('diária 09:30');
    expect(dataOf(nodes, 'n').routineLabel).toBeUndefined();
  });
});

describe('gate fields', () => {
  it('labels approve by whether the gate feeds the schedule step', () => {
    const graph = defaultPersonaPipelineGraph();
    const nodes = nodesIn(graph);
    expect(dataOf(nodes, 'approve-idea').gateApproveLabel).toBe('aprovar');
    expect(dataOf(nodes, 'approve-cut').gateApproveLabel).toBe('aprovar · agendar');
    expect(dataOf(nodes, 'approve-idea').gateScheduled).toBe(false);
    expect(dataOf(nodes, 'approve-cut').gateScheduled).toBe(true);
    expect(dataOf(nodes, 'approve-cut').gateLabel).toBe('gate');
  });

  it('leaves gate fields off plain steps', () => {
    const nodes = nodesIn(defaultPersonaPipelineGraph());
    const ideas = dataOf(nodes, 'ideas');
    expect(ideas.gateLabel).toBeUndefined();
    expect(ideas.gateApproveLabel).toBeUndefined();
    expect(ideas.gateScheduled).toBeUndefined();
    expect(ideas.gateLines).toBeUndefined();
  });

  it('does not count a reject edge to the schedule step as scheduled', () => {
    const graph = makeGraph([
      makeNode('gate', 'human_approval', 0, 0),
      makeNode('pub', 'schedule', 400, 0),
    ], [{ id: 'gate-pub-reject', source: 'gate', target: 'pub', kind: 'reject' }]);
    expect(dataOf(nodesIn(graph), 'gate').gateScheduled).toBe(false);
    expect(dataOf(nodesIn(graph), 'gate').gateApproveLabel).toBe('aprovar');
  });

  it('finds the schedule step behind a second forward target', () => {
    const graph = makeGraph([
      makeNode('gate', 'human_approval', 0, 0),
      makeNode('gen', 'generate', 400, 0),
      makeNode('pub', 'schedule', 800, 0),
    ], [fwd('gate', 'gen'), fwd('gate', 'pub')]);
    expect(dataOf(nodesIn(graph), 'gate').gateScheduled).toBe(true);
  });
});

describe('add-step affordances', () => {
  const graph = makeGraph([
    makeNode('first', 'ideas', 0, 0),
    makeNode('mid', 'generate', 400, 0),
    makeNode('pub', 'schedule', 800, 0),
  ], [fwd('first', 'mid'), fwd('mid', 'pub')]);

  it('offers add-after on every step except the schedule step', () => {
    const nodes = nodesIn(graph);
    expect(dataOf(nodes, 'first').onAddAfter).toBeTypeOf('function');
    expect(dataOf(nodes, 'mid').onAddAfter).toBeTypeOf('function');
    expect(dataOf(nodes, 'pub').onAddAfter).toBeUndefined();
    expect(dataOf(nodes, 'mid').addAfterLabel).toBe('depois');
  });

  it('offers add-before everywhere when no step has a previous one', () => {
    const nodes = nodesIn(graph, { hasPrevious: () => false });
    expect(dataOf(nodes, 'pub').onAddBefore).toBeTypeOf('function');
    expect(dataOf(nodes, 'mid').onAddBefore).toBeTypeOf('function');
    expect(dataOf(nodes, 'first').onAddBefore).toBeTypeOf('function');
  });

  it('offers add-before past the first step only on the schedule step', () => {
    const nodes = nodesIn(graph, { hasPrevious: () => true });
    expect(dataOf(nodes, 'first').onAddBefore).toBeUndefined();
    expect(dataOf(nodes, 'mid').onAddBefore).toBeUndefined();
    expect(dataOf(nodes, 'pub').onAddBefore).toBeTypeOf('function');
    expect(dataOf(nodes, 'mid').addBeforeLabel).toBe('antes');
  });

  it('wires the callbacks with the node id and chosen type', () => {
    const onAddBefore = vi.fn();
    const onAddAfter = vi.fn();
    const nodes = nodesIn(graph, { onAddBefore, onAddAfter });
    dataOf(nodes, 'mid').onAddAfter?.('edit');
    expect(onAddAfter).toHaveBeenCalledWith('mid', 'edit');
    dataOf(nodes, 'pub').onAddBefore?.('script');
    expect(onAddBefore).toHaveBeenCalledWith('pub', 'script');
  });

  it('hides every affordance while a save is pending', () => {
    const nodes = nodesIn(graph, { pending: true, onResize: () => undefined });
    const mid = dataOf(nodes, 'mid');
    expect(mid.onAddAfter).toBeUndefined();
    expect(mid.onAddBefore).toBeUndefined();
    expect(mid.onRemove).toBeUndefined();
    expect(mid.onResize).toBeUndefined();
  });
});

describe('node data basics', () => {
  it('calls remove with the node id and labels the actions', () => {
    const onRemove = vi.fn();
    const nodes = nodesIn(defaultPersonaPipelineGraph(), { onRemove });
    const ideas = dataOf(nodes, 'ideas');
    expect(ideas.removeLabel).toBe('remover');
    expect(ideas.addBeforeLabel).toBe('antes');
    ideas.onRemove?.();
    expect(onRemove).toHaveBeenCalledWith('ideas');
  });

  it('formats ready and claimed counts, defaulting missing counts to zero', () => {
    const nodes = nodesIn(defaultPersonaPipelineGraph(), {
      counts: { ideas: { ready: 7, claimed: 2 } },
    });
    const ideas = dataOf(nodes, 'ideas');
    expect(ideas.readyLabel).toBe('7 prontos');
    expect(ideas.claimedLabel).toBe('2 em curso');
    expect(ideas.claimed).toBe(2);
    const generate = dataOf(nodes, 'generate');
    expect(generate.readyLabel).toBe('0 prontos');
    expect(generate.claimedLabel).toBe('0 em curso');
    expect(generate.claimed).toBe(0);
  });

  it('marks only the selected node and keeps the flow type and position', () => {
    const graph = defaultPersonaPipelineGraph();
    const nodes = nodesIn(graph, { selectedId: 'generate' });
    for (const node of nodes) {
      expect(node.type).toBe('pipeline');
      expect(node.selected).toBe(node.id === 'generate');
      expect(node.position).toEqual(graph.nodes.find((entry) => entry.id === node.id)?.position);
    }
  });

  it('trims instructions and drops blank ones', () => {
    const graph = makeGraph([
      makeNode('a', 'ideas', 0, 0, { instructions: '  texto  ' }),
      makeNode('b', 'ideas', 400, 0, { instructions: '   ' }),
      makeNode('c', 'ideas', 800, 0),
    ], []);
    const nodes = nodesIn(graph);
    expect(dataOf(nodes, 'a').instructions).toBe('texto');
    expect(dataOf(nodes, 'b').instructions).toBeUndefined();
    expect(dataOf(nodes, 'c').instructions).toBeUndefined();
  });

  it('passes the saved size through and leaves it off otherwise', () => {
    const graph = makeGraph([
      makeNode('a', 'ideas', 0, 0, {}, { width: 300, height: 200 }),
      makeNode('b', 'ideas', 400, 0),
    ], []);
    const nodes = nodesIn(graph);
    expect(dataOf(nodes, 'a').width).toBe(300);
    expect(dataOf(nodes, 'a').height).toBe(200);
    expect(dataOf(nodes, 'b').width).toBeUndefined();
    expect(dataOf(nodes, 'b').height).toBeUndefined();
  });

  it('labels only review nodes as external', () => {
    const graph = makeGraph([
      makeNode('up', 'review', 0, 0),
      makeNode('plain', 'ideas', 400, 0),
    ], []);
    const nodes = nodesIn(graph);
    expect(dataOf(nodes, 'up').externalLabel).toBe('externo');
    expect(dataOf(nodes, 'plain').externalLabel).toBeUndefined();
  });

  it('forwards resize end events to the resize callback', () => {
    const onResize = vi.fn();
    const nodes = nodesIn(defaultPersonaPipelineGraph(), { onResize });
    const ideas = dataOf(nodes, 'ideas');
    expect(ideas.onResize).toBeTypeOf('function');
    ideas.onResize?.(450, 300);
    expect(onResize).toHaveBeenCalledWith('ideas', { width: 450, height: 300 });
  });

  it('leaves resize off when no callback is provided', () => {
    const nodes = nodesIn(defaultPersonaPipelineGraph());
    expect(dataOf(nodes, 'ideas').onResize).toBeUndefined();
  });
});

describe('parked gate lines', () => {
  it('skips items without text, with a blank first line, or parked at another gate', () => {
    const items = [
      gateItem({ id: 'aaaaaaaa-0001-4111-8111-111111111111', output: {} }),
      gateItem({ id: 'aaaaaaaa-0002-4111-8111-111111111111', output: { text: '\nsegunda linha' } }),
      gateItem({ id: 'aaaaaaaa-0003-4111-8111-111111111111', output: { text: '  com espaços  \nresto' } }),
      gateItem({ id: 'aaaaaaaa-0004-4111-8111-111111111111', nodeId: 'approve-idea', output: { text: 'outro gate' } }),
    ];
    const gate = dataOf(flowNodes({}, items), 'approve-cut');
    expect(gate.gateLines).toEqual([
      { key: 'aaaaaaaa-0003-4111-8111-111111111111', text: 'com espaços', mark: 'check' },
    ]);
    expect(gate.gateSummary).toBe('3 aguardando decisão');
  });

  it('ignores items parked on another persona at the same gate id', () => {
    const items = [
      gateItem({ id: 'aaaaaaaa-0001-4111-8111-111111111111', output: { text: 'desta persona' } }),
      gateItem({
        id: 'aaaaaaaa-0002-4111-8111-111111111111',
        personaId: '99999999-9999-4999-8999-999999999999',
        output: { text: 'de outra persona' },
        rejectComments: [{ comment: 'não' }],
      }),
    ];
    const gate = dataOf(flowNodes({}, items), 'approve-cut');
    expect(gate.gateLines).toEqual([
      { key: 'aaaaaaaa-0001-4111-8111-111111111111', text: 'desta persona', mark: 'check' },
    ]);
    expect(gate.gateSummary).toBe('1 aguardando decisão');
  });

  it('ignores items parked on another pipeline of the same persona', () => {
    const items = [
      gateItem({ id: 'aaaaaaaa-0001-4111-8111-111111111111', output: { text: 'desta pipeline' } }),
      gateItem({
        id: 'aaaaaaaa-0002-4111-8111-111111111111',
        pipelineId: '88888888-8888-4888-8888-888888888888',
        pipelineSlug: 'promo',
        output: { text: 'de outra pipeline' },
      }),
      gateItem({
        id: 'aaaaaaaa-0003-4111-8111-111111111111',
        pipelineId: '99999999-9999-4999-8999-999999999999',
        pipelineSlug: 'default',
        output: { text: 'de outra versão' },
      }),
    ];
    const gate = dataOf(flowNodes({}, items), 'approve-cut');
    expect(gate.gateLines).toEqual([
      { key: 'aaaaaaaa-0001-4111-8111-111111111111', text: 'desta pipeline', mark: 'check' },
      { key: 'aaaaaaaa-0003-4111-8111-111111111111', text: 'de outra versão', mark: 'check' },
    ]);
    expect(gate.gateSummary).toBe('2 aguardando decisão');
  });

  it('counts items sent back on an earlier loop as still waiting', () => {
    const items = [1, 2].map((index) => gateItem({
      id: `aaaaaaaa-000${index}-4111-8111-111111111111`,
      output: { text: `Item ${index}` },
      rejectComments: [{ comment: 'não' }],
    }));
    const gate = dataOf(flowNodes({}, items), 'approve-cut');
    expect(gate.gateSummary).toBe('2 aguardando decisão');
    expect(gate.gateLines?.map((line) => line.mark)).toEqual(['check', 'check']);
  });
});

describe('routed handles and used sides', () => {
  const graph = makeGraph([
    makeNode('left', 'ideas', 0, 300),
    makeNode('mid', 'generate', 400, 300),
    makeNode('top', 'edit', 400, 0),
    makeNode('back', 'schedule', 800, 300),
  ], [
    fwd('left', 'mid'),
    fwd('mid', 'top'),
    fwd('top', 'back'),
    fwd('back', 'left'),
    { id: 'mid-left-back', source: 'mid', target: 'left', kind: 'reject' },
  ]);

  it('routes horizontal, vertical and backward edges to the right handles', () => {
    const edges = buildPipelineFlowEdges(graph, {}, t);
    const byId = new Map(edges.map((edge) => [edge.id, edge]));
    expect(byId.get('left-mid')?.sourceHandle).toBeUndefined();
    expect(byId.get('left-mid')?.targetHandle).toBeUndefined();
    expect(byId.get('mid-top')).toMatchObject({ sourceHandle: 'top', targetHandle: 'bottom' });
    expect(byId.get('top-back')?.sourceHandle).toBeUndefined();
    expect(byId.get('back-left')).toMatchObject({ sourceHandle: 'left', targetHandle: 'right' });
  });

  it('records every used side per node', () => {
    const nodes = nodesIn(graph);
    expect(new Set(dataOf(nodes, 'mid').sourceSides)).toEqual(new Set(['top', 'left']));
    expect(new Set(dataOf(nodes, 'mid').targetSides)).toEqual(new Set(['left']));
    expect(new Set(dataOf(nodes, 'left').sourceSides)).toEqual(new Set(['right']));
    expect(new Set(dataOf(nodes, 'left').targetSides)).toEqual(new Set(['right']));
    expect(new Set(dataOf(nodes, 'top').targetSides)).toEqual(new Set(['bottom']));
    expect(new Set(dataOf(nodes, 'back').targetSides)).toEqual(new Set(['left']));
  });

  it('leaves sides undefined on an isolated node', () => {
    const lonely = nodesIn(makeGraph([makeNode('solo', 'ideas', 0, 0)], []));
    expect(dataOf(lonely, 'solo').sourceSides).toBeUndefined();
    expect(dataOf(lonely, 'solo').targetSides).toBeUndefined();
  });

  it('does not route edges whose endpoints are missing', () => {
    const broken = makeGraph([makeNode('a', 'ideas', 0, 0)], [
      fwd('a', 'ghost'),
      fwd('ghost', 'a'),
    ]);
    const edges = buildPipelineFlowEdges(broken, {}, t);
    for (const edge of edges) {
      expect(edge.sourceHandle).toBeUndefined();
      expect(edge.targetHandle).toBeUndefined();
      expect(edge.data?.sourceType).toBe(edge.source === 'a' ? 'ideas' : undefined);
    }
  });

  it('keeps diagonal ties on the horizontal routing', () => {
    const diagonal = makeGraph([
      makeNode('a', 'ideas', 0, 0),
      makeNode('b', 'edit', 200, 200),
    ], [fwd('a', 'b')]);
    const [edge] = buildPipelineFlowEdges(diagonal, {}, t);
    expect(edge?.sourceHandle).toBeUndefined();
    expect(edge?.targetHandle).toBeUndefined();
  });
});

describe('forward edge labels', () => {
  function labelsOn(graph: PersonaPipelineGraph, counts: Record<string, { ready: number; claimed: number }>) {
    return new Map(buildPipelineFlowEdges(graph, counts, t).map((edge) => [edge.id, edge]));
  }

  it('keeps the reject edge free of label and tone', () => {
    const edges = labelsOn(defaultPersonaPipelineGraph(), {});
    const reject = edges.get('approve-cut-edit-reject');
    expect(reject?.data).toEqual({ kind: 'reject', sourceType: 'human_approval' });
  });

  it('labels plain edges with the source queue under the enter tone', () => {
    const edges = labelsOn(defaultPersonaPipelineGraph(), { 'approve-idea': { ready: 3, claimed: 0 } });
    expect(edges.get('approve-idea-generate')?.data).toMatchObject({ label: '3 entram', tone: 'enter' });
  });

  it('leaves the label off when the source has nothing ready', () => {
    const edges = labelsOn(defaultPersonaPipelineGraph(), {});
    expect(edges.get('approve-idea-generate')?.data?.label).toBeUndefined();
    expect(edges.get('approve-idea-generate')?.data?.tone).toBe('flow');
  });

  it('does not use the ratio pill when ideas has nothing ready', () => {
    const edges = labelsOn(defaultPersonaPipelineGraph(), { 'approve-idea': { ready: 3, claimed: 0 } });
    expect(edges.get('ideas-approve-idea')?.data?.label).toBeUndefined();
  });

  it('uses the upload label from generate even with empty queues', () => {
    const edges = labelsOn(defaultPersonaPipelineGraph(), {});
    expect(edges.get('generate-edit')?.data).toMatchObject({ label: 'sobe o vídeo', tone: 'flow' });
  });

  it('falls back to the enter count when a schedule edge has no review queue', () => {
    const graph = makeGraph([
      makeNode('pub', 'schedule', 0, 0),
      makeNode('rev', 'review', 400, 0),
    ], [fwd('pub', 'rev')]);
    const edges = labelsOn(graph, { pub: { ready: 5, claimed: 0 } });
    expect(edges.get('pub-rev')?.data).toMatchObject({ label: '5 entram', tone: 'enter' });
  });

  it('leaves a schedule edge unlabelled when both queues are empty', () => {
    const graph = makeGraph([
      makeNode('pub', 'schedule', 0, 0),
      makeNode('rev', 'review', 400, 0),
    ], [fwd('pub', 'rev')]);
    const edges = labelsOn(graph, {});
    expect(edges.get('pub-rev')?.data?.label).toBeUndefined();
    expect(edges.get('pub-rev')?.data?.tone).toBe('flow');
  });
});
