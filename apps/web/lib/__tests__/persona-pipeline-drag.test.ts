import { describe, expect, it } from 'vitest';
import { defaultPersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';
import { addPipelineNode, movePipelineNode, removePipelineEdge, setPipelineRejectTarget } from '@/lib/persona-pipeline-edit';

describe('pipeline drag and drop edits', () => {
  it('moves only the dragged node and keeps it inside the contract limits', () => {
    const graph = defaultPersonaPipelineGraph();
    const moved = movePipelineNode(graph, graph.nodes[0]?.id ?? '', { x: 99999, y: -5 });
    expect(moved.nodes[0]?.position).toEqual({ x: 20000, y: -5 });
    expect(moved.nodes[1]?.position).toEqual(graph.nodes[1]?.position);
  });

  it('adds a node where it was dropped', () => {
    const next = addPipelineNode(defaultPersonaPipelineGraph(), 'edit', 'Editor', { x: 300, y: 120 });
    expect(next.nodes.at(-1)?.position).toEqual({ x: 300, y: 120 });
  });

  it('removes a connection', () => {
    const graph = defaultPersonaPipelineGraph();
    const edgeId = graph.edges.find((item) => item.kind === 'forward')?.id ?? '';
    expect(graph.edges.map((item) => item.id)).toContain(edgeId);
    expect(removePipelineEdge(graph, edgeId).edges.map((item) => item.id)).not.toContain(edgeId);
  });

  it('clears the reject settings when the reject connection is removed', () => {
    const graph = defaultPersonaPipelineGraph();
    const target = graph.nodes[0]?.id ?? '';
    const source = graph.nodes[1]?.id ?? '';
    const rejecting = setPipelineRejectTarget(graph, source, target);
    const edgeId = rejecting.edges.find((item) => item.kind === 'reject' && item.source === source)?.id ?? '';
    expect(rejecting.edges.map((item) => item.id)).toContain(edgeId);
    const next = removePipelineEdge(rejecting, edgeId);
    expect(next.nodes.find((node) => node.id === source)?.config.rejectTargetId).toBeUndefined();
    expect(next.edges.map((item) => item.id)).not.toContain(edgeId);
  });
});
