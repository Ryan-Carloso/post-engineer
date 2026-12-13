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
}

function routineLabel(node: PipelineNode, t: PipelineTranslate): string | undefined {
  const routine = node.config.routine;
  if (routine === undefined) return undefined;
  if (routine.kind === 'queue') return t('personaPipeline.routineQueue');
  return t('personaPipeline.routineDaily', { time: routine.at });
}

function gateApproveLabel(scheduled: boolean, t: PipelineTranslate): string {
  return scheduled ? t('personaPipeline.gateApproveSchedule') : t('personaPipeline.gateApprove');
}

function forwardTargets(graph: PersonaPipelineGraph): Map<string, string[]> {
  const targets = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (edge.kind !== 'forward') continue;
    const current = targets.get(edge.source);
    if (current === undefined) {
      targets.set(edge.source, [edge.target]);
      continue;
    }
    current.push(edge.target);
  }
  return targets;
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
  nodeById: Map<string, PipelineNode>;
  targets: Map<string, string[]>;
}

function flowNodeData(node: PipelineNode, context: FlowBuildContext, lookups: NodeLookups): PipelineFlowNode['data'] {
  const { counts, t } = context;
  const gate = node.type === 'human_approval';
  const outgoing = lookups.targets.get(node.id);
  const scheduled = outgoing !== undefined
    && outgoing.some((target) => lookups.nodeById.get(target)?.type === 'schedule');
  const rejectTarget = node.config.rejectTargetId;
  const rejectNode = rejectTarget === undefined ? undefined : lookups.nodeById.get(rejectTarget);
  const instructions = node.config.instructions?.trim();
  const rejectHint = gate && rejectNode !== undefined
    ? t('personaPipeline.gateRejectHint', { target: t(PIPELINE_NODE_LABEL[rejectNode.type]) })
    : undefined;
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
    gateLabel: gate ? t('personaPipeline.gate') : undefined,
    gateApproveLabel: gate ? gateApproveLabel(scheduled, t) : undefined,
    gateScheduled: gate ? scheduled : undefined,
    gateRejectHint: rejectHint,
  };
}

export function buildPipelineFlowNodes(context: FlowBuildContext): PipelineFlowNode[] {
  const { graph, selectedId } = context;
  const lookups: NodeLookups = {
    nodeById: new Map(graph.nodes.map((node) => [node.id, node] as const)),
    targets: forwardTargets(graph),
  };
  return graph.nodes.map((node) => ({
    id: node.id,
    type: 'pipeline',
    position: node.position,
    selected: node.id === selectedId,
    data: flowNodeData(node, context, lookups),
  }));
}

export function buildPipelineFlowEdges(
  graph: PersonaPipelineGraph,
  counts: Record<string, { ready: number; claimed: number }>,
  t: PipelineTranslate,
): Edge[] {
  return graph.edges.map((edge) => {
    const ready = counts[edge.source]?.ready ?? 0;
    if (edge.kind !== 'forward') {
      return { id: edge.id, source: edge.source, target: edge.target, data: { kind: edge.kind } };
    }
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      data: {
        kind: edge.kind,
        label: ready > 0 ? t('personaPipeline.enterCount', { count: String(ready) }) : t('personaPipeline.flowDirect'),
        tone: ready > 0 ? 'enter' : 'flow',
      },
    };
  });
}
