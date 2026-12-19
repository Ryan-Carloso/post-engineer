import type { Edge } from '@xyflow/react';
import type { PersonaPipelineGraph, PipelineNode, PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import type { TranslationKey } from '@/lib/i18n';
import type { PipelineFlowNode } from './pipeline-flow-node';
import { PIPELINE_NODE_LABEL } from './pipeline-node-meta';

export type PipelineTranslate = (key: TranslationKey, vars?: Record<string, string | number>) => string;

interface FlowBuildContext {
  graph: PersonaPipelineGraph;
  counts: Record<string, { ready: number; claimed: number }>;
  selectedId: string | null;
  pending: boolean;
  t: PipelineTranslate;
  hasPrevious: (id: string) => boolean;
  onRemove: (id: string) => void;
  onAddBefore: (id: string, type: PipelineNodeType) => void;
  onAddAfter: (id: string, type: PipelineNodeType) => void;
  onResize?: (id: string, size: { width: number; height: number }) => void;
}

function routineLabel(node: PipelineNode, t: PipelineTranslate): string | undefined {
  const routine = node.config.routine;
  if (routine === undefined) return undefined;
  if (routine.kind === 'queue') return t('personaPipeline.routineQueue');
  return t('personaPipeline.routineDaily', { time: routine.at });
}

function addBefore(node: PipelineNode, context: FlowBuildContext): ((type: PipelineNodeType) => void) | undefined {
  if (context.pending) return undefined;
  if (node.type !== 'schedule' && context.hasPrevious(node.id)) return undefined;
  return (type) => context.onAddBefore(node.id, type);
}

function addAfter(node: PipelineNode, context: FlowBuildContext): ((type: PipelineNodeType) => void) | undefined {
  if (context.pending) return undefined;
  if (node.type === 'schedule') return undefined;
  return (type) => context.onAddAfter(node.id, type);
}

interface NodeLookups {
  sides: Map<string, { source: Set<string>; target: Set<string> }>;
}

function usedSides(graph: PersonaPipelineGraph): Map<string, { source: Set<string>; target: Set<string> }> {
  const byId = new Map(graph.nodes.map((n) => [n.id, n] as const));
  const sides = new Map<string, { source: Set<string>; target: Set<string> }>();
  const entry = (id: string) => {
    const found = sides.get(id) ?? { source: new Set<string>(), target: new Set<string>() };
    sides.set(id, found);
    return found;
  };
  for (const edge of graph.edges) {
    const handles = routedHandles(byId.get(edge.source), byId.get(edge.target));
    entry(edge.source).source.add(sourceSideFor(handles.sourceHandle));
    entry(edge.target).target.add(targetSideFor(handles.targetHandle));
  }
  return sides;
}

function sourceSideFor(handle: string | undefined): string {
  if (handle === 'bottom') return 'bottom';
  if (handle === 'top') return 'top';
  if (handle === 'left') return 'left';
  return 'right';
}

function targetSideFor(handle: string | undefined): string {
  if (handle === 'top') return 'top';
  if (handle === 'bottom') return 'bottom';
  if (handle === 'right') return 'right';
  return 'left';
}

function flowNodeData(node: PipelineNode, context: FlowBuildContext, lookups: NodeLookups): PipelineFlowNode['data'] {
  const { counts, t } = context;
  const instructions = node.config.instructions?.trim();
  const nodeSides = lookups.sides.get(node.id);
  return {
    removeLabel: t('personaPipeline.removeNode'),
    onRemove: context.pending ? undefined : () => context.onRemove(node.id),
    addBeforeLabel: t('personaPipeline.addBefore'),
    onAddBefore: addBefore(node, context),
    addAfterLabel: t('personaPipeline.addAfter'),
    onAddAfter: addAfter(node, context),
    nodeType: node.type,
    title: t(PIPELINE_NODE_LABEL[node.type]),
    botRole: node.config.botRole,
    readyLabel: t('personaPipeline.ready', { count: String(counts[node.id]?.ready ?? 0) }),
    claimedLabel: t('personaPipeline.claimed', { count: String(counts[node.id]?.claimed ?? 0) }),
    claimed: counts[node.id]?.claimed ?? 0,
    externalLabel: node.type === 'review' ? t('personaPipeline.external') : undefined,
    instructions: instructions !== undefined && instructions.length > 0 ? instructions : undefined,
    routineLabel: routineLabel(node, t),
    width: node.size?.width,
    height: node.size?.height,
    sourceSides: nodeSides === undefined ? undefined : [...nodeSides.source],
    targetSides: nodeSides === undefined ? undefined : [...nodeSides.target],
    onResize: context.onResize === undefined || context.pending
      ? undefined
      : (width: number, height: number) => context.onResize?.(node.id, { width, height }),
  };
}

export function buildPipelineFlowNodes(context: FlowBuildContext): PipelineFlowNode[] {
  const { graph, selectedId } = context;
  const lookups: NodeLookups = {
    sides: usedSides(graph),
  };
  return graph.nodes.map((node) => ({
    id: node.id,
    type: 'pipeline',
    position: node.position,
    selected: node.id === selectedId,
    data: flowNodeData(node, context, lookups),
  }));
}

interface ForwardLabel {
  label?: string;
  tone: 'flow' | 'enter';
}

function forwardLabel(
  source: PipelineNode | undefined,
  target: PipelineNode | undefined,
  targetReady: number,
  sourceReady: number,
  t: PipelineTranslate,
): ForwardLabel {
  if (source !== undefined && source.type === 'generate') {
    return { label: t('personaPipeline.edgeUpload'), tone: 'flow' };
  }
  if (target !== undefined && target.type === 'review' && targetReady > 0) {
    return { label: t('personaPipeline.edgeReviewQueue', { count: String(targetReady) }), tone: 'flow' };
  }
  if (source !== undefined && source.type === 'ideas' && sourceReady > 0 && targetReady > 0) {
    return { label: t('personaPipeline.edgeRatio', { entered: String(targetReady), total: String(sourceReady) }), tone: 'enter' };
  }
  if (sourceReady > 0) {
    return { label: t('personaPipeline.enterCount', { count: String(sourceReady) }), tone: 'enter' };
  }
  return { tone: 'flow' };
}

function routedHandles(
  source: PipelineNode | undefined,
  target: PipelineNode | undefined,
): { sourceHandle?: string; targetHandle?: string } {
  if (source === undefined || target === undefined) return {};
  const dy = target.position.y - source.position.y;
  const dx = target.position.x - source.position.x;
  if (Math.abs(dy) > Math.abs(dx)) {
    return dy > 0
      ? { sourceHandle: 'bottom', targetHandle: 'top' }
      : { sourceHandle: 'top', targetHandle: 'bottom' };
  }
  return dx < 0 ? { sourceHandle: 'left', targetHandle: 'right' } : {};
}

export function buildPipelineFlowEdges(
  graph: PersonaPipelineGraph,
  counts: Record<string, { ready: number; claimed: number }>,
  t: PipelineTranslate,
): Edge[] {
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node] as const));
  return graph.edges.map((edge) => {
    const handles = routedHandles(nodeById.get(edge.source), nodeById.get(edge.target));
    const label = forwardLabel(
      nodeById.get(edge.source),
      nodeById.get(edge.target),
      counts[edge.target]?.ready ?? 0,
      counts[edge.source]?.ready ?? 0,
      t,
    );
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      ...handles,
      data: { label: label.label, tone: label.tone, sourceType: nodeById.get(edge.source)?.type },
    };
  });
}
