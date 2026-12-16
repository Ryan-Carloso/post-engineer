import { describe, expect, it } from 'vitest';
import { defaultPersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';
import {
  addPipelineNode,
  connectPipelineNodes,
  removePipelineNode,
  resizePipelineNode,
  setPipelineRejectTarget,
  stripPipelineRejectEdges,
  updatePipelineNode,
} from '@/lib/persona-pipeline-edit';

function graph() {
  return structuredClone(defaultPersonaPipelineGraph());
}

describe('persona pipeline edits', () => {
  it('adds a node with a unique id, an empty tool and captions only on edit', () => {
    const withScript = addPipelineNode(graph(), 'script', 'Roteirista');
    expect(withScript.nodes.at(-1)).toEqual({
      id: 'script',
      type: 'script',
      position: { x: 48 + (6 % 4) * 40, y: 48 + 6 * 16 },
      config: { botRole: 'Roteirista', tool: '', claimLeaseMinutes: 15, captions: false },
    });
    expect(withScript.edges).toEqual(graph().edges);
    const second = addPipelineNode(withScript, 'script', 'Outro');
    expect(second.nodes.at(-1)?.id).toBe('script-2');
    const edited = addPipelineNode(graph(), 'edit', 'Editor');
    expect(edited.nodes.at(-1)?.config.captions).toBe(true);
  });

  it('removes a node, its edges and any reject that pointed at it', () => {
    const removed = removePipelineNode(graph(), 'edit');
    expect(removed.nodes.map((node) => node.id)).toEqual(['ideas', 'approve-idea', 'generate', 'approve-cut', 'schedule']);
    expect(removed.edges.some((edge) => edge.source === 'edit' || edge.target === 'edit')).toBe(false);
    expect(removed.nodes.find((node) => node.id === 'approve-cut')?.config.rejectTargetId).toBeUndefined();
    expect(removed.nodes.find((node) => node.id === 'approve-cut')?.config.maxLoops).toBeUndefined();
  });

  it('patches one node and leaves the others untouched', () => {
    const next = updatePipelineNode(graph(), 'ideas', { botRole: 'Pesquisador', tool: 'search' });
    expect(next.nodes.find((node) => node.id === 'ideas')?.config).toMatchObject({ botRole: 'Pesquisador', tool: 'search' });
    expect(next.nodes.find((node) => node.id === 'edit')?.config.botRole).toBe('Editor');
    expect(next.edges).toEqual(graph().edges);
    expect(updatePipelineNode(graph(), 'missing', { tool: 'x' }).nodes).toEqual(graph().nodes);
  });

  it('sets and clears the reject edge and keeps an existing loop cap', () => {
    const set = setPipelineRejectTarget(graph(), 'approve-idea', 'ideas');
    expect(set.nodes.find((node) => node.id === 'approve-idea')?.config).toMatchObject({ rejectTargetId: 'ideas', maxLoops: 3 });
    expect(set.edges).toContainEqual({ id: 'approve-idea-ideas-reject', source: 'approve-idea', target: 'ideas', kind: 'reject' });
    const kept = setPipelineRejectTarget(
      updatePipelineNode(set, 'approve-idea', { maxLoops: 2 }),
      'approve-idea',
      'ideas',
    );
    expect(kept.nodes.find((node) => node.id === 'approve-idea')?.config.maxLoops).toBe(2);
    expect(kept.edges.filter((edge) => edge.kind === 'reject' && edge.source === 'approve-idea')).toHaveLength(1);
    const cleared = setPipelineRejectTarget(set, 'approve-idea', null);
    expect(cleared.nodes.find((node) => node.id === 'approve-idea')?.config.rejectTargetId).toBeUndefined();
    expect(cleared.edges.some((edge) => edge.kind === 'reject' && edge.source === 'approve-idea')).toBe(false);
  });

  it('strips reject edges and their config, leaving forward edges untouched', () => {
    const withReject = setPipelineRejectTarget(graph(), 'approve-idea', 'ideas');
    const stripped = stripPipelineRejectEdges(withReject);
    expect(stripped.edges.some((edge) => edge.kind === 'reject')).toBe(false);
    expect(stripped.edges.filter((edge) => edge.kind === 'forward')).toEqual(
      withReject.edges.filter((edge) => edge.kind === 'forward'),
    );
    expect(stripped.nodes.find((node) => node.id === 'approve-idea')?.config.rejectTargetId).toBeUndefined();
    expect(stripped.nodes.find((node) => node.id === 'approve-idea')?.config.maxLoops).toBeUndefined();
    expect(stripPipelineRejectEdges(stripped)).toBe(stripped);
  });

  it('connects a forward edge once and ignores a self connection', () => {
    const connected = connectPipelineNodes(graph(), 'ideas', 'edit');
    expect(connected.edges.at(-1)).toEqual({ id: 'ideas-edit', source: 'ideas', target: 'edit', kind: 'forward' });
    expect(connectPipelineNodes(connected, 'ideas', 'edit').edges).toHaveLength(connected.edges.length);
    expect(connectPipelineNodes(graph(), 'ideas', 'ideas')).toEqual(graph());
  });

  it('clamps and rounds a resized node into the schema bounds and leaves the others untouched', () => {
    const clamped = resizePipelineNode(graph(), 'ideas', { width: 199.6, height: 900.4 });
    expect(clamped.nodes.find((node) => node.id === 'ideas')?.size).toEqual({ width: 200, height: 720 });
    expect(clamped.nodes.find((node) => node.id === 'generate')?.size).toBeUndefined();
    const rounded = resizePipelineNode(graph(), 'generate', { width: 321.4, height: 180.6 });
    expect(rounded.nodes.find((node) => node.id === 'generate')?.size).toEqual({ width: 321, height: 181 });
    const tooSmall = resizePipelineNode(graph(), 'edit', { width: 520, height: 40 });
    expect(tooSmall.nodes.find((node) => node.id === 'edit')?.size).toEqual({ width: 520, height: 90 });
  });
});
