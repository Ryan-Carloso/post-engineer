import { describe, expect, it } from 'vitest';
import { defaultPersonaPipelineGraph, parsePersonaPipelineGraph } from '@/lib/contracts/persona-pipeline';
import { insertPipelineNode, removePipelineNode } from '@/lib/persona-pipeline-edit';

type Graph = ReturnType<typeof defaultPersonaPipelineGraph>;

const links = (graph: Graph) => graph.edges.filter((edge) => edge.kind === 'forward').map((edge) => `${edge.source}>${edge.target}`);

describe('adding and removing pipeline steps', () => {
  it('inserts a step right before the schedule step and stays valid', () => {
    const next = insertPipelineNode(defaultPersonaPipelineGraph(), 'script', 'Script', null);
    expect(links(next)).toEqual(expect.arrayContaining(['edit>script', 'script>schedule']));
    expect(links(next)).not.toContain('edit>schedule');
    expect(parsePersonaPipelineGraph(next).ok).toBe(true);
  });

  it('inserts after the selected step and makes room for it', () => {
    const graph = defaultPersonaPipelineGraph();
    const next = insertPipelineNode(graph, 'script', 'Script', 'ideas');
    expect(links(next)).toEqual(expect.arrayContaining(['ideas>script', 'script>generate']));
    expect(next.nodes.at(-1)?.position).toEqual({ x: 460, y: 40 });
    expect(next.nodes.find((node) => node.id === 'generate')?.position).toEqual({ x: 920, y: 40 });
    expect(parsePersonaPipelineGraph(next).ok).toBe(true);
  });

  it('inserts before the schedule step when that one is selected', () => {
    const next = insertPipelineNode(defaultPersonaPipelineGraph(), 'edit', 'Editor', 'schedule');
    expect(links(next)).toEqual(expect.arrayContaining(['edit>edit-2', 'edit-2>schedule']));
  });

  it('wires a schedule step back after it was removed', () => {
    const without = removePipelineNode(defaultPersonaPipelineGraph(), 'schedule');
    const next = insertPipelineNode(without, 'schedule', 'Publisher', null);
    expect(links(next)).toContain('edit>schedule');
    expect(parsePersonaPipelineGraph(next).ok).toBe(true);
  });

  it('puts a step back at the start of the flow', () => {
    const without = removePipelineNode(defaultPersonaPipelineGraph(), 'ideas');
    const next = insertPipelineNode(without, 'ideas', 'Ideator', 'generate', 'before');
    expect(links(next)).toContain('ideas>generate');
    expect(parsePersonaPipelineGraph(next).ok).toBe(true);
  });

  it('joins the neighbours when a middle step is removed', () => {
    const next = removePipelineNode(defaultPersonaPipelineGraph(), 'generate');
    expect(links(next)).toContain('ideas>edit');
    expect(parsePersonaPipelineGraph(next).ok).toBe(true);
  });

  it('adds no link when the first step is removed', () => {
    const next = removePipelineNode(defaultPersonaPipelineGraph(), 'ideas');
    expect(links(next)).toHaveLength(2);
    expect(parsePersonaPipelineGraph(next).ok).toBe(true);
  });
});
