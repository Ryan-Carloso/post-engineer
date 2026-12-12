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
      'review',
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
      { id: 'out', source: 'ideas', target: 'edit', kind: 'forward' },
      { id: 'back', source: 'edit', target: 'ideas', kind: 'forward' },
    ];
    expect(issueOf(value)).toBe('forward_cycle');
  });

  it('rejects two starts and a graph with no schedule', () => {
    const value = graph();
    value.edges = value.edges.filter((edge) => edge.source !== 'ideas');
    expect(issueOf(value)).toBe('start_count');
    const noSchedule = graph();
    noSchedule.nodes = noSchedule.nodes.filter((node) => node.type !== 'schedule');
    noSchedule.edges = noSchedule.edges.filter((edge) => edge.target !== 'schedule' && edge.source !== 'schedule');
    expect(issueOf(noSchedule)).toBe('schedule_missing');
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
