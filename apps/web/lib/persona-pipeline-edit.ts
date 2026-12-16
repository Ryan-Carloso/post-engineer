import {
  PIPELINE_DEFAULT_CLAIM_LEASE_MINUTES,
  PIPELINE_DEFAULT_MAX_LOOPS,
  type PersonaPipelineGraph,
  type PipelineNode,
  type PipelineNodeType,
} from '@/lib/contracts/persona-pipeline';

const COORDINATE_LIMIT = 20000;
const COLUMN_WIDTH = 460;

function insideCanvas({ x, y }: PipelineNode['position']): PipelineNode['position'] {
  const clamp = (value: number) => Math.min(COORDINATE_LIMIT, Math.max(-COORDINATE_LIMIT, value));
  return { x: clamp(x), y: clamp(y) };
}

export function resizePipelineNode(
  graph: PersonaPipelineGraph,
  id: string,
  size: { width: number; height: number },
): PersonaPipelineGraph {
  const clamped = {
    width: Math.round(Math.min(560, Math.max(200, size.width))),
    height: Math.round(Math.min(720, Math.max(90, size.height))),
  };
  return {
    ...graph,
    nodes: graph.nodes.map((node) => (node.id === id ? { ...node, size: clamped } : node)),
  };
}

export function movePipelineNode(graph: PersonaPipelineGraph, id: string, position: PipelineNode['position']): PersonaPipelineGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => (node.id === id ? { ...node, position: insideCanvas(position) } : node)),
  };
}

export function removePipelineEdge(graph: PersonaPipelineGraph, edgeId: string): PersonaPipelineGraph {
  const removed = graph.edges.find((edge) => edge.id === edgeId);
  if (removed === undefined) return graph;
  if (removed.kind === 'reject') return setPipelineRejectTarget(graph, removed.source, null);
  return { ...graph, edges: graph.edges.filter((edge) => edge.id !== edgeId) };
}

export function addPipelineNode(
  graph: PersonaPipelineGraph,
  type: PipelineNodeType,
  botRole: string,
  position?: PipelineNode['position'],
): PersonaPipelineGraph {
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
    position: position
      ? insideCanvas(position)
      : { x: 48 + (graph.nodes.length % 4) * 40, y: 48 + graph.nodes.length * 16 },
    config: {
      botRole,
      tool: '',
      claimLeaseMinutes: PIPELINE_DEFAULT_CLAIM_LEASE_MINUTES,
      captions: type === 'edit',
      ...(type === 'custom' ? { label: botRole } : {}),
    },
  };
  return { nodes: [...graph.nodes, node], edges: graph.edges };
}

type PipelineLink = PersonaPipelineGraph['edges'][number];

function forwardLink(source: string, target: string): PipelineLink {
  return { id: `${source}-${target}`.slice(0, 64), source, target, kind: 'forward' };
}

function insertionPoint(graph: PersonaPipelineGraph, anchorId: string | null, side: 'before' | 'after') {
  const forward = graph.edges.filter((edge) => edge.kind === 'forward');
  const selected = graph.nodes.find((node) => node.id === anchorId);
  const anchor = selected ?? graph.nodes.find((node) => node.type === 'schedule');
  const beforeAnchor = side === 'before' || selected === undefined || selected.type === 'schedule';
  const split = forward.find((edge) => (beforeAnchor ? edge.target : edge.source) === anchor?.id);
  if (split !== undefined) return { split, source: split.source, target: split.target };
  if (anchor !== undefined && (side === 'before' && selected !== undefined || anchor.type === 'schedule')) {
    return { split, source: undefined, target: anchor.id };
  }
  const tail = anchor ?? [...graph.nodes].reverse().find((node) => forward.every((edge) => edge.source !== node.id));
  return { split, source: tail?.id, target: undefined };
}

export function insertPipelineNode(
  graph: PersonaPipelineGraph,
  type: PipelineNodeType,
  botRole: string,
  anchorId: string | null,
  side: 'before' | 'after' = 'after',
): PersonaPipelineGraph {
  const { split, source, target } = insertionPoint(graph, anchorId, side);
  const next = graph.nodes.find((node) => node.id === target);
  const previous = graph.nodes.find((node) => node.id === source);
  const position = next?.position ?? (previous ? { x: previous.position.x + COLUMN_WIDTH, y: previous.position.y } : undefined);
  const added = addPipelineNode(graph, type, botRole, position);
  const id = added.nodes[added.nodes.length - 1]?.id ?? type;
  const nodes = added.nodes.map((node) => {
    if (next === undefined || node.id === id) return node;
    if (node.position.y !== next.position.y || node.position.x < next.position.x) return node;
    return { ...node, position: insideCanvas({ x: node.position.x + COLUMN_WIDTH, y: node.position.y }) };
  });
  const edges = graph.edges.filter((edge) => edge.id !== split?.id);
  if (source !== undefined) edges.push(forwardLink(source, id));
  if (target !== undefined) edges.push(forwardLink(id, target));
  return { nodes, edges };
}

export function removePipelineNode(graph: PersonaPipelineGraph, id: string): PersonaPipelineGraph {
  const forward = graph.edges.filter((edge) => edge.kind === 'forward');
  const into = forward.filter((edge) => edge.target === id);
  const out = forward.filter((edge) => edge.source === id);
  const bridge =
    into.length === 1 && out.length === 1 && into[0] && out[0] && into[0].source !== out[0].target
      ? [forwardLink(into[0].source, out[0].target)]
      : [];
  return {
    nodes: graph.nodes
      .filter((node) => node.id !== id)
      .map((node) => {
        if (node.config.rejectTargetId !== id) return node;
        const { rejectTargetId: _target, maxLoops: _loops, ...config } = node.config;
        return { ...node, config };
      }),
    edges: [...graph.edges.filter((edge) => edge.source !== id && edge.target !== id), ...bridge],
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

export function stripPipelineRejectEdges(graph: PersonaPipelineGraph): PersonaPipelineGraph {
  let changed = false;
  const edges = graph.edges.filter((edge) => {
    if (edge.kind !== 'reject') return true;
    changed = true;
    return false;
  });
  const nodes = graph.nodes.map((node) => {
    if (node.config.rejectTargetId === undefined) return node;
    changed = true;
    const { rejectTargetId: _target, maxLoops: _loops, ...config } = node.config;
    return { ...node, config };
  });
  return changed ? { nodes, edges } : graph;
}

export function connectPipelineNodes(graph: PersonaPipelineGraph, source: string, target: string): PersonaPipelineGraph {
  if (source === target) return graph;
  if (graph.edges.some((edge) => edge.kind === 'forward' && edge.source === source && edge.target === target)) return graph;
  return {
    ...graph,
    edges: [...graph.edges, { id: `${source}-${target}`, source, target, kind: 'forward' }],
  };
}
