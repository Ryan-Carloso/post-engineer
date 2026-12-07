import {
  PIPELINE_DEFAULT_CLAIM_LEASE_MINUTES,
  PIPELINE_DEFAULT_MAX_LOOPS,
  type PersonaPipelineGraph,
  type PipelineNode,
  type PipelineNodeType,
} from '@/lib/contracts/persona-pipeline';

export function addPipelineNode(graph: PersonaPipelineGraph, type: PipelineNodeType, botRole: string): PersonaPipelineGraph {
  const taken = new Set(graph.nodes.map((node) => node.id));
  let id: string = type;
  let suffix = 2;
  while (taken.has(id)) {
    id = `${type}-${suffix}`;
    suffix += 1;
  }
  const node: PipelineNode = {
    id,
    type,
    position: { x: 48 + (graph.nodes.length % 4) * 40, y: 48 + graph.nodes.length * 16 },
    config: {
      botRole,
      tool: '',
      claimLeaseMinutes: PIPELINE_DEFAULT_CLAIM_LEASE_MINUTES,
      captions: type === 'edit',
    },
  };
  return { nodes: [...graph.nodes, node], edges: graph.edges };
}

export function removePipelineNode(graph: PersonaPipelineGraph, id: string): PersonaPipelineGraph {
  return {
    nodes: graph.nodes
      .filter((node) => node.id !== id)
      .map((node) => {
        if (node.config.rejectTargetId !== id) return node;
        const { rejectTargetId: _target, maxLoops: _loops, ...config } = node.config;
        return { ...node, config };
      }),
    edges: graph.edges.filter((edge) => edge.source !== id && edge.target !== id),
  };
}

export function updatePipelineNode(
  graph: PersonaPipelineGraph,
  id: string,
  patch: Partial<PipelineNode['config']>,
): PersonaPipelineGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => (node.id === id ? { ...node, config: { ...node.config, ...patch } } : node)),
  };
}

export function setPipelineRejectTarget(graph: PersonaPipelineGraph, sourceId: string, targetId: string | null): PersonaPipelineGraph {
  const edges = graph.edges.filter((edge) => !(edge.kind === 'reject' && edge.source === sourceId));
  const nodes = graph.nodes.map((node) => {
    if (node.id !== sourceId) return node;
    if (targetId === null) {
      const { rejectTargetId: _target, maxLoops: _loops, ...config } = node.config;
      return { ...node, config };
    }
    return {
      ...node,
      config: { ...node.config, rejectTargetId: targetId, maxLoops: node.config.maxLoops ?? PIPELINE_DEFAULT_MAX_LOOPS },
    };
  });
  if (targetId !== null) {
    edges.push({ id: `${sourceId}-${targetId}-reject`, source: sourceId, target: targetId, kind: 'reject' });
  }
  return { nodes, edges };
}

export function connectPipelineNodes(graph: PersonaPipelineGraph, source: string, target: string): PersonaPipelineGraph {
  if (source === target) return graph;
  if (graph.edges.some((edge) => edge.kind === 'forward' && edge.source === source && edge.target === target)) return graph;
  return {
    ...graph,
    edges: [...graph.edges, { id: `${source}-${target}`, source, target, kind: 'forward' }],
  };
}
