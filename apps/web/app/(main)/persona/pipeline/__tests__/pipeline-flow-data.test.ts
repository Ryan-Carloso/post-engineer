import { describe, expect, it } from 'vitest';
import { defaultPersonaPipelineGraph, type PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import type { PipelineGateItem } from '@/lib/pipeline-item-view';
import { buildPipelineFlowEdges, buildPipelineFlowNodes } from '../pipeline-flow-data';
import type { TranslationKey } from '@/lib/i18n';

const templates: Partial<Record<TranslationKey, string>> = {
  'personaPipeline.edgeRatio': '{entered} de {total}',
  'personaPipeline.edgeUpload': 'sobe o vídeo',
  'personaPipeline.edgeReviewQueue': '{count} p/ revisão',
  'personaPipeline.enterCount': '{count} entram',
  'personaPipeline.flowDirect': 'flui →',
  'personaPipeline.gateSummaryOk': '{approved} aprovadas',
  'personaPipeline.gateSummaryMixed': '{approved} aprovadas · {rejected} apagadas',
  'personaPipeline.gateRejectHint': '✓ segue · ✕ apaga',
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

  it('labels the edge leaving the schedule step with the review queue count', () => {
    const graph = defaultPersonaPipelineGraph();
    const withReview = {
      ...graph,
      nodes: [...graph.nodes, { ...graph.nodes[graph.nodes.length - 1], id: 'review', type: 'review' as PipelineNodeType, position: { x: 880, y: 220 } }],
      edges: [...graph.edges, { id: 'schedule-review', source: 'schedule', target: 'review', kind: 'forward' as const }],
    };
    const edges = buildPipelineFlowEdges(withReview, { review: { ready: 2, claimed: 0 } }, t);
    const edge = edges.find((entry) => entry.id === 'schedule-review');
    expect(edge?.data?.label).toBe('2 p/ revisão');
  });
});

describe('buildPipelineFlowNodes', () => {
  it('lists the parked gate items with their marks and the tally', () => {
    const nodes = flowNodes({}, [
      gateItem({ id: 'aaaaaaaa-1111-4111-8111-111111111111', output: { text: 'Rotina de sono em 3 passos' } }),
      gateItem({ id: 'aaaaaaaa-2222-4222-8222-222222222222', output: { text: 'Café da manhã proteico' }, rejectComments: [{ comment: 'varia o ângulo' }] }),
    ]);
    const gate = nodes.find((node) => node.id === 'approve-cut');
    expect(gate?.data.gateLines).toEqual([
      { key: 'aaaaaaaa-1111-4111-8111-111111111111', text: 'Rotina de sono em 3 passos', mark: 'check' },
      { key: 'aaaaaaaa-2222-4222-8222-222222222222', text: 'Café da manhã proteico', mark: 'cross' },
    ]);
    expect(gate?.data.gateSummary).toBe('1 aprovadas · 1 apagadas');
    expect(gate?.data.gateRejectHint).toBe('✓ segue · ✕ apaga');
  });

  it('caps the parked lines and keeps a plain tally when nothing was sent back', () => {
    const items = [1, 2, 3, 4].map((index) => gateItem({
      id: `aaaaaaaa-000${index}-4111-8111-111111111111`,
      output: { text: `Item ${index}` },
    }));
    const gate = flowNodes({}, items).find((node) => node.id === 'approve-cut');
    expect(gate?.data.gateLines).toHaveLength(3);
    expect(gate?.data.gateSummary).toBe('3 aprovadas');
  });

  it('leaves the gate without lines when nothing is parked there', () => {
    const gate = flowNodes({ 'approve-cut': { ready: 0, claimed: 0 } }, []).find((node) => node.id === 'approve-cut');
    expect(gate?.data.gateLines).toBeUndefined();
    expect(gate?.data.gateSummary).toBeUndefined();
    expect(gate?.data.gateRejectHint).toBe('✓ segue · ✕ apaga');
  });
});
