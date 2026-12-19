import { describe, expect, it } from 'vitest';
import { defaultPersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';
import {
  addPipelineNode,
  connectPipelineNodes,
  removePipelineEdge,
  removePipelineNode,
  resizePipelineNode,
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
      position: { x: 48 + (4 % 4) * 40, y: 48 + 4 * 16 },
      config: { botRole: 'Roteirista', tool: '', claimLeaseMinutes: 15, captions: false },
    });
    expect(withScript.edges).toEqual(graph().edges);
    const second = addPipelineNode(withScript, 'script', 'Outro');
    expect(second.nodes.at(-1)?.id).toBe('script-2');
    const edited = addPipelineNode(graph(), 'edit', 'Editor');
    expect(edited.nodes.at(-1)?.config.captions).toBe(true);
  });

  it('removes one edge and ignores an unknown id', () => {
    const before = graph();
    const [first, ...rest] = before.edges;
    expect(removePipelineEdge(before, first?.id ?? '').edges).toEqual(rest);
    expect(removePipelineEdge(before, 'nope')).toBe(before);
  });

  it('removes a node and its edges', () => {
    const removed = removePipelineNode(graph(), 'edit');
    expect(removed.nodes.map((node) => node.id)).toEqual(['ideas', 'generate', 'schedule']);
    expect(removed.edges.some((edge) => edge.source === 'edit' || edge.target === 'edit')).toBe(false);
  });

  it('patches one node and leaves the others untouched', () => {
    const next = updatePipelineNode(graph(), 'ideas', { botRole: 'Pesquisador', tool: 'search' });
    expect(next.nodes.find((node) => node.id === 'ideas')?.config).toMatchObject({ botRole: 'Pesquisador', tool: 'search' });
    expect(next.nodes.find((node) => node.id === 'edit')?.config.botRole).toBe('Editor');
    expect(next.edges).toEqual(graph().edges);
    expect(updatePipelineNode(graph(), 'missing', { tool: 'x' }).nodes).toEqual(graph().nodes);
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
