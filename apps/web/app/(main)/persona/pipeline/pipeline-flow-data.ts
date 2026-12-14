import type { Edge } from '@xyflow/react';
import type { PersonaPipelineGraph, PipelineNode, PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import type { TranslationKey } from '@/lib/i18n';
import type { PipelineGateItem } from '@/lib/pipeline-item-view';
import { gatePayloadView } from '@/lib/pipeline-gate';
import type { PipelineFlowNode, PipelineGateLine } from './pipeline-flow-node';
import { PIPELINE_NODE_LABEL } from './pipeline-node-meta';

export type PipelineTranslate = (key: TranslationKey, vars?: Record<string, string | number>) => string;

const GATE_LINE_LIMIT = 3;

interface FlowBuildContext {
  graph: PersonaPipelineGraph;
  personaId: string;
  pipelineId: string | null;
  counts: Record<string, { ready: number; claimed: number }>;
  gateItems: readonly PipelineGateItem[];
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

function firstLine(text: string): string | undefined {
  const line = text.split('\n').at(0);
  if (line === undefined) return undefined;
  const trimmed = line.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

interface ParkedGate {
  lines: PipelineGateLine[];
  approved: number;
  rejected: number;
}

function parkedSummary(nodeId: string, context: FlowBuildContext): ParkedGate {
  const lines: PipelineGateLine[] = [];
  let approved = 0;
  let rejected = 0;
  for (const item of context.gateItems) {
    if (item.personaId !== context.personaId || item.pipelineId !== context.pipelineId || item.nodeId !== nodeId) continue;
    const text = gatePayloadView(item.output).text;
    if (text === null) continue;
    const line = firstLine(text);
    if (line === undefined) continue;
    const mark = item.rejectComments.length > 0 ? 'cross' : 'check';
    if (mark === 'check') approved += 1;
    else rejected += 1;
    if (lines.length < GATE_LINE_LIMIT) lines.push({ key: item.id, text: line, mark });
  }
  return { lines, approved, rejected };
}

function gateSummary(parked: ParkedGate, t: PipelineTranslate): string | undefined {
  if (parked.lines.length === 0) return undefined;
  if (parked.rejected === 0) return t('personaPipeline.gateSummaryOk', { approved: parked.approved });
  return t('personaPipeline.gateSummaryMixed', { approved: parked.approved, rejected: parked.rejected });
}

interface NodeLookups {
  nodeById: Map<string, PipelineNode>;
  targets: Map<string, string[]>;
  sides: Map<string, { source: Set<string>; target: Set<string> }>;
}

interface GateFields {
  gateLabel?: string;
  gateApproveLabel?: string;
  gateScheduled?: boolean;
  gateRejectHint?: string;
  gateSummary?: string;
  gateLines?: PipelineGateLine[];
}

function gateFields(node: PipelineNode, context: FlowBuildContext, scheduled: boolean): GateFields {
  if (node.type !== 'human_approval') return {};
  const parked = parkedSummary(node.id, context);
  const lines = parked.lines.length === 0 ? undefined : parked.lines;
  return {
    gateLabel: context.t('personaPipeline.gate'),
    gateApproveLabel: gateApproveLabel(scheduled, context.t),
    gateScheduled: scheduled,
    gateRejectHint: context.t('personaPipeline.gateRejectHint'),
    gateSummary: gateSummary(parked, context.t),
    gateLines: lines,
  };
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
  const outgoing = lookups.targets.get(node.id);
  const scheduled = outgoing !== undefined
    && outgoing.some((target) => lookups.nodeById.get(target)?.type === 'schedule');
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
    ...gateFields(node, context, scheduled),
  };
}

export function buildPipelineFlowNodes(context: FlowBuildContext): PipelineFlowNode[] {
  const { graph, selectedId } = context;
  const lookups: NodeLookups = {
    nodeById: new Map(graph.nodes.map((node) => [node.id, node] as const)),
    targets: forwardTargets(graph),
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
  targetReady: number,
  sourceReady: number,
  t: PipelineTranslate,
): ForwardLabel {
  if (source !== undefined && source.type === 'generate') {
    return { label: t('personaPipeline.edgeUpload'), tone: 'flow' };
  }
  if (source !== undefined && source.type === 'schedule' && targetReady > 0) {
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
    if (edge.kind !== 'forward') {
      return { id: edge.id, source: edge.source, target: edge.target, ...handles, data: { kind: edge.kind, sourceType: nodeById.get(edge.source)?.type } };
    }
    const label = forwardLabel(
      nodeById.get(edge.source),
      counts[edge.target]?.ready ?? 0,
      counts[edge.source]?.ready ?? 0,
      t,
    );
    return {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      ...handles,
      data: { kind: edge.kind, label: label.label, tone: label.tone, sourceType: nodeById.get(edge.source)?.type },
    };
  });
}
