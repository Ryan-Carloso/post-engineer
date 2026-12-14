import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';
import {
  PIPELINE_DEFAULT_MAX_LOOPS,
  PIPELINE_GRAPH_MAX_BYTES,
  PIPELINE_NODE_TYPES,
  defaultPersonaPipelineGraph,
  parsePersonaPipelineGraph,
  type PersonaPipelineGraph,
  type PipelineGraphIssue,
} from '@/lib/contracts/persona-pipeline';

const shared = await import(
  pathToFileURL(join(findRepoRoot(import.meta.url), 'shared/contracts/persona-pipeline.ts')).href,
) as typeof import('@/lib/contracts/persona-pipeline');

function graph(): PersonaPipelineGraph {
  const fromShared = shared.defaultPersonaPipelineGraph();
  expect(defaultPersonaPipelineGraph()).toEqual(fromShared);
  return structuredClone(fromShared);
}

function parseBoth(value: unknown) {
  const fromShared = shared.parsePersonaPipelineGraph(value);
  const fromCopy = parsePersonaPipelineGraph(value);
  expect(fromCopy).toEqual(fromShared);
  return fromShared;
}

function issueOf(value: unknown): PipelineGraphIssue {
  const parsed = parseBoth(value);
  if (parsed.ok) throw new Error('expected the graph to be rejected');
  return parsed.issue;
}

describe('parsePersonaPipelineGraph', () => {
  it('runs the shared contract as its own module', () => {
    expect(shared.parsePersonaPipelineGraph).not.toBe(parsePersonaPipelineGraph);
    expect(parseBoth(graph()).ok).toBe(true);
  });

  it('accepts the default template: one start, one schedule, and a capped reject back to edit', () => {
    const parsed = parseBoth(graph());
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.nodes.map((node) => node.type)).toEqual([
      'ideas',
      'human_approval',
      'generate',
      'edit',
      'human_approval',
      'schedule',
    ]);
    expect(PIPELINE_NODE_TYPES).toHaveLength(8);
    expect(PIPELINE_NODE_TYPES).toContain('review');
    expect(PIPELINE_NODE_TYPES).toContain('custom');
    const reject = parsed.value.edges.find((edge) => edge.kind === 'reject');
    expect(reject).toEqual({ id: 'approve-cut-edit-reject', source: 'approve-cut', target: 'edit', kind: 'reject' });
    const approval = parsed.value.nodes.find((node) => node.id === 'approve-cut');
    expect(approval?.config.maxLoops).toBe(PIPELINE_DEFAULT_MAX_LOOPS);
    expect(approval?.config.rejectTargetId).toBe('edit');
    expect(parsed.value.nodes.find((node) => node.id === 'edit')?.config.captions).toBe(true);
    expect(parsed.value.nodes.find((node) => node.id === 'ideas')?.config.rejectTargetId).toBeUndefined();
  });

  it('keeps a reject edge back to the start from counting as a second start', () => {
    const value = graph();
    const approval = value.nodes.find((node) => node.id === 'approve-cut');
    if (approval === undefined) throw new Error('missing approval');
    approval.config.rejectTargetId = 'ideas';
    const reject = value.edges.find((edge) => edge.kind === 'reject');
    if (reject === undefined) throw new Error('missing reject');
    reject.target = 'ideas';
    const parsed = parseBoth(value);
    expect(parsed.ok).toBe(true);
  });

  it('fills the default loop cap when a reject cycle omits maxLoops', () => {
    const value = graph();
    const approval = value.nodes.find((node) => node.id === 'approve-cut');
    if (approval === undefined) throw new Error('missing approval');
    delete approval.config.maxLoops;
    const parsed = parseBoth(value);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.nodes.find((node) => node.id === 'approve-cut')?.config.maxLoops).toBe(3);
  });

  it('rejects a forward cycle', () => {
    const value = graph();
    value.edges = [
      { id: 'out-1', source: 'ideas', target: 'approve-idea', kind: 'forward' },
      { id: 'out-2', source: 'approve-idea', target: 'generate', kind: 'forward' },
      { id: 'out-3', source: 'generate', target: 'edit', kind: 'forward' },
      { id: 'out-4', source: 'edit', target: 'approve-cut', kind: 'forward' },
      { id: 'out-5', source: 'approve-cut', target: 'schedule', kind: 'forward' },
      { id: 'back', source: 'schedule', target: 'ideas', kind: 'forward' },
    ];
    expect(issueOf(value)).toBe('forward_cycle');
  });

  it('rejects two starts and a graph with no schedule', () => {
    const value = graph();
    value.edges = [
      { id: 'keep-1', source: 'ideas', target: 'approve-idea', kind: 'forward' },
      { id: 'keep-2', source: 'generate', target: 'edit', kind: 'forward' },
      { id: 'keep-3', source: 'edit', target: 'approve-cut', kind: 'forward' },
      { id: 'keep-4', source: 'approve-cut', target: 'schedule', kind: 'forward' },
    ];
    expect(issueOf(value)).toBe('start_count');
    const noSchedule = graph();
    noSchedule.nodes = noSchedule.nodes.filter((node) => node.type !== 'schedule');
    noSchedule.edges = noSchedule.edges.filter((edge) => edge.target !== 'schedule' && edge.source !== 'schedule');
    expect(issueOf(noSchedule)).toBe('schedule_missing');
  });

  it('rejects a pipeline with fewer than two nodes', () => {
    const value = graph();
    const schedule = value.nodes.find((node) => node.type === 'schedule');
    if (schedule === undefined) throw new Error('missing schedule');
    value.nodes = [schedule];
    value.edges = [];
    expect(issueOf(value)).toBe('min_nodes');
  });

  it('reads a legacy single-schedule pipeline but still refuses new saves of it', () => {
    const value = graph();
    const schedule = value.nodes.find((node) => node.type === 'schedule');
    if (schedule === undefined) throw new Error('missing schedule');
    value.nodes = [schedule];
    value.edges = [];
    expect(issueOf(value)).toBe('min_nodes');
    const legacy = shared.parsePersonaPipelineGraph(value, true);
    expect(legacy.ok).toBe(true);
    expect(parsePersonaPipelineGraph(value, true)).toEqual(legacy);

    const oneIdea = graph();
    const ideas = oneIdea.nodes.find((node) => node.type === 'ideas');
    if (ideas === undefined) throw new Error('missing ideas');
    oneIdea.nodes = [ideas];
    oneIdea.edges = [];
    expect(shared.parsePersonaPipelineGraph(oneIdea, true).ok).toBe(false);

    const twoSchedules = structuredClone(value);
    twoSchedules.nodes.push({ ...structuredClone(schedule), id: 'schedule-2' });
    expect(shared.parsePersonaPipelineGraph(twoSchedules, true).ok).toBe(false);

    const scheduleWithEdge = structuredClone(value);
    scheduleWithEdge.edges = [{ id: 'schedule-self', source: 'schedule', target: 'schedule', kind: 'forward' }];
    expect(shared.parsePersonaPipelineGraph(scheduleWithEdge, true).ok).toBe(false);
  });

  it('rejects a node that is not wired to anything', () => {
    const value = graph();
    const edit = value.nodes.find((node) => node.id === 'edit');
    if (edit === undefined) throw new Error('missing edit');
    value.nodes.push({ ...structuredClone(edit), id: 'loose' });
    expect(issueOf(value)).toBe('orphan_node');
  });

  it('rejects a dangling edge and a reject target on an edit node', () => {
    const dangling = graph();
    dangling.edges.push({ id: 'gone', source: 'edit', target: 'missing', kind: 'forward' });
    expect(issueOf(dangling)).toBe('dangling_edge');
    const onEdit = graph();
    const edit = onEdit.nodes.find((node) => node.id === 'edit');
    if (edit === undefined) throw new Error('missing edit');
    edit.config.rejectTargetId = 'ideas';
    onEdit.edges.push({ id: 'edit-reject', source: 'edit', target: 'ideas', kind: 'reject' });
    expect(issueOf(onEdit)).toBe('reject_target');
  });

  it('rejects a second forward edge out of one node', () => {
    const value = graph();
    value.edges.push({ id: 'branch', source: 'ideas', target: 'edit', kind: 'forward' });
    expect(issueOf(value)).toBe('parallel_branch');
  });

  it('rejects an oversized body as invalid before naming a field', () => {
    const parsed = parseBoth({ pad: 'x'.repeat(PIPELINE_GRAPH_MAX_BYTES) });
    expect(parsed).toEqual({ ok: false, issue: 'invalid', error: 'graph: invalid' });
  });

  it('names the field when the graph shape is wrong', () => {
    const parsed = parseBoth({ nodes: 'nope', edges: [] });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.issue).toBe('invalid');
    expect(parsed.error.startsWith('graph.nodes')).toBe(true);
  });

  it('rejects two nodes that share an id', () => {
    const value = graph();
    const first = value.nodes[0];
    const second = value.nodes[1];
    if (first === undefined || second === undefined) throw new Error('missing nodes');
    second.id = first.id;
    expect(issueOf(value)).toBe('invalid');
  });

  it('accepts an integer node size in bounds and rejects out-of-range or fractional sizes', () => {
    const sized = graph();
    const first = sized.nodes[0];
    if (first === undefined) throw new Error('missing nodes');
    first.size = { width: 320, height: 180 };
    expect(parseBoth(sized).ok).toBe(true);
    const badSizes = [
      { width: 199, height: 180 },
      { width: 561, height: 180 },
      { width: 320, height: 89 },
      { width: 320, height: 721 },
      { width: 320.5, height: 180 },
    ];
    for (const size of badSizes) {
      const value = graph();
      const node = value.nodes[0];
      if (node === undefined) throw new Error('missing nodes');
      node.size = size;
      expect(issueOf(value)).toBe('invalid');
    }
  });

  it('rejects a reject cycle whose target is not earlier on the forward path', () => {
    const value = graph();
    const approval = value.nodes.find((node) => node.id === 'approve-idea');
    if (approval === undefined) throw new Error('missing approval');
    approval.config.rejectTargetId = 'schedule';
    approval.config.maxLoops = 3;
    value.edges.push({ id: 'forward-reject', source: 'approve-idea', target: 'schedule', kind: 'reject' });
    expect(issueOf(value)).toBe('reject_target');
  });

  it('rejects a repeated edge id, a self-edge, and a schedule with a forward exit', () => {
    const repeated = graph();
    const first = repeated.edges[0];
    const second = repeated.edges[1];
    if (first === undefined || second === undefined) throw new Error('missing edges');
    second.id = first.id;
    expect(issueOf(repeated)).toBe('invalid');

    const loop = graph();
    loop.edges.push({ id: 'self', source: 'edit', target: 'edit', kind: 'forward' });
    expect(issueOf(loop)).toBe('dangling_edge');

    const node = (id: string, type: 'ideas' | 'schedule' | 'edit') => ({
      id,
      type,
      position: { x: 0, y: 0 },
      config: { botRole: id, tool: '', claimLeaseMinutes: 15, captions: type === 'edit' },
    });
    expect(issueOf({
      nodes: [node('ideas', 'ideas'), node('schedule', 'schedule'), node('edit', 'edit')],
      edges: [
        { id: 'a', source: 'ideas', target: 'schedule', kind: 'forward' },
        { id: 'b', source: 'schedule', target: 'edit', kind: 'forward' },
      ],
    })).toBe('schedule_missing');
  });
});

describe('the step config the issue asked for', () => {
  function withNode(extra: Record<string, unknown>): PersonaPipelineGraph {
    const value = graph();
    const ideas = value.nodes.find((node) => node.id === 'ideas');
    if (ideas === undefined) throw new Error('missing ideas');
    Object.assign(ideas.config, extra);
    return value;
  }

  it('keeps label, instructions and a queue routine', () => {
    const parsed = parseBoth(withNode({ label: 'Garimpo', instructions: 'procure 10 ideias', routine: { kind: 'queue' } }));
    expect(parsed.ok).toBe(true);
  });

  it('accepts a daily routine with a count and refuses a bad clock', () => {
    expect(parseBoth(withNode({ routine: { kind: 'daily', at: '09:00', count: 10 } })).ok).toBe(true);
    expect(issueOf(withNode({ routine: { kind: 'daily', at: '9:00' } }))).toBe('invalid');
    expect(issueOf(withNode({ routine: { kind: 'daily', at: '24:00' } }))).toBe('invalid');
    expect(issueOf(withNode({ routine: { kind: 'weekly', at: '09:00' } }))).toBe('invalid');
  });

  it('refuses a count outside 1-100 and a routine it does not know', () => {
    expect(issueOf(withNode({ routine: { kind: 'daily', at: '09:00', count: 0 } }))).toBe('invalid');
    expect(issueOf(withNode({ routine: { kind: 'daily', at: '09:00', count: 101 } }))).toBe('invalid');
    expect(issueOf(withNode({ routine: { kind: 'daily', at: '09:00', extra: 1 } }))).toBe('invalid');
  });

  it('caps the label and the instructions', () => {
    expect(parseBoth(withNode({ label: 'x'.repeat(60) })).ok).toBe(true);
    expect(issueOf(withNode({ label: 'x'.repeat(61) }))).toBe('invalid');
    expect(issueOf(withNode({ label: '' }))).toBe('invalid');
    expect(parseBoth(withNode({ instructions: 'x'.repeat(2000) })).ok).toBe(true);
    expect(issueOf(withNode({ instructions: 'x'.repeat(2001) }))).toBe('invalid');
  });

  it('keeps control characters out of the instructions', () => {
    expect(issueOf(withNode({ instructions: 'linha\u0001quebrada' }))).toBe('invalid');
  });

  it('refuses a custom step without a label', () => {
    const value = graph();
    value.nodes.push({ id: 'extra', type: 'custom', position: { x: 0, y: 400 }, config: { botRole: 'Agente', tool: '', claimLeaseMinutes: 15, captions: false } } as never);
    expect(issueOf(value)).toBe('custom_label');
  });

  it('accepts a labelled custom step wired into the path', () => {
    const value = graph();
    value.nodes.push({
      id: 'extra',
      type: 'custom',
      position: { x: 0, y: 400 },
      config: { botRole: 'Agente', tool: '', claimLeaseMinutes: 15, captions: false, label: 'Pesquisa' },
    });
    value.edges = value.edges.filter((edge) => !(edge.source === 'generate' && edge.target === 'edit'));
    value.edges.push(
      { id: 'generate-extra', source: 'generate', target: 'extra', kind: 'forward' },
      { id: 'extra-edit', source: 'extra', target: 'edit', kind: 'forward' },
    );
    expect(parseBoth(value).ok).toBe(true);
  });
});

describe('the item payload', () => {
  it('takes text, links or media but never nothing', () => {
    expect(shared.PipelinePayloadSchema.safeParse({ text: 'uma ideia' }).success).toBe(true);
    expect(shared.PipelinePayloadSchema.safeParse({ links: ['https://drive.google.com/file/d/1'] }).success).toBe(true);
    expect(shared.PipelinePayloadSchema.safeParse({ media: [{ url: 'https://cdn.example.com/a.mp4', kind: 'video' }] }).success).toBe(true);
    expect(shared.PipelinePayloadSchema.safeParse({}).success).toBe(false);
    expect(shared.PipelinePayloadSchema.safeParse({ links: [] }).success).toBe(false);
  });

  it('refuses a link that is not http and a media kind it does not know', () => {
    expect(shared.PipelinePayloadSchema.safeParse({ links: ['file:///tmp/a.mp4'] }).success).toBe(false);
    expect(shared.PipelinePayloadSchema.safeParse({ media: [{ url: 'https://cdn.example.com/a', kind: 'pdf' }] }).success).toBe(false);
  });

  it('caps a fan-out at ten payloads', () => {
    const one = { text: 'ideia' };
    expect(shared.PipelinePayloadListSchema.safeParse(Array.from({ length: 10 }, () => one)).success).toBe(true);
    expect(shared.PipelinePayloadListSchema.safeParse(Array.from({ length: 11 }, () => one)).success).toBe(false);
    expect(shared.PipelinePayloadListSchema.safeParse([]).success).toBe(false);
  });

  it('rejects a slug the router would not accept', () => {
    expect(shared.PipelineSlugSchema.safeParse('promo-2026').success).toBe(true);
    expect(shared.PipelineSlugSchema.safeParse('Promo').success).toBe(false);
    expect(shared.PipelineSlugSchema.safeParse('-promo').success).toBe(false);
    expect(shared.PipelineSlugSchema.safeParse('a'.repeat(49)).success).toBe(false);
  });
});
