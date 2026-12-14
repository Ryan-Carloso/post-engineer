'use client';

import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Check, Plus, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import { PipelineAddMenu } from './pipeline-add-menu';
import { PIPELINE_NODE_STRIPE, PIPELINE_NODE_TINT } from './pipeline-node-meta';

export interface PipelineGateLine {
  key: string;
  text: string;
  mark: 'check' | 'cross';
}

interface PipelineFlowData extends Record<string, unknown> {
  nodeType: PipelineNodeType;
  title: string;
  botRole: string;
  readyLabel: string;
  claimedLabel: string;
  claimed: number;
  externalLabel?: string;
  instructions?: string;
  routineLabel?: string;
  gateLabel?: string;
  gateApproveLabel?: string;
  gateScheduled?: boolean;
  gateRejectHint?: string;
  gateSummary?: string;
  gateLines?: readonly PipelineGateLine[];
  removeLabel?: string;
  onRemove?: () => void;
  addBeforeLabel?: string;
  onAddBefore?: (type: PipelineNodeType) => void;
  addAfterLabel?: string;
  onAddAfter?: (type: PipelineNodeType) => void;
}

export type PipelineFlowNode = Node<PipelineFlowData, 'pipeline'>;

const ROUND_BUTTON =
  'nodrag nopan absolute grid size-8 place-items-center rounded-full border border-[#3a3a3a] bg-[#101010] text-[#a8b6dc] shadow-[0_8px_20px_rgba(0,0,0,0.45)] transition-colors';

function AddStepButton({ id, side, label, onPick }: { id: string; side: 'before' | 'after'; label: string; onPick: (type: PipelineNodeType) => void }) {
  return (
    <PipelineAddMenu onPick={onPick}>
      <button
        type="button"
        aria-label={label}
        title={label}
        data-testid={`pipeline-node-add-${side}-${id}`}
        onClick={(event) => event.stopPropagation()}
        className={cn(ROUND_BUTTON, '-bottom-4 hover:border-[#60a5fa] hover:text-[#60a5fa]', side === 'before' ? '-left-3' : '-right-3')}
      >
        <Plus className="size-4" aria-hidden />
      </button>
    </PipelineAddMenu>
  );
}

function RemoveButton({ id, data }: { id: string; data: PipelineFlowData }) {
  if (data.onRemove === undefined) return null;
  return (
    <button
      type="button"
      aria-label={`${data.removeLabel}: ${data.title}`}
      title={data.removeLabel}
      data-testid={`pipeline-node-remove-${id}`}
      onClick={(event) => {
        event.stopPropagation();
        data.onRemove?.();
      }}
      className={cn(ROUND_BUTTON, '-top-3 -right-3 hover:border-[#f87171] hover:text-[#f87171]')}
    >
      <X className="size-4" aria-hidden />
    </button>
  );
}

function GatePill({ label, scheduled }: { label: string; scheduled: boolean }) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold tracking-wide',
        scheduled
          ? 'border border-[#a98427] bg-[#2a1f05] text-[#fbbf24]'
          : 'bg-[#fbbf24] text-[#231a04]',
      )}
    >
      {label}
    </span>
  );
}

function StepHeader({ data }: { data: PipelineFlowData }) {
  return (
    <div className="flex items-start gap-2 px-4 pt-3">
      <span aria-hidden className={cn('mt-1.5 size-2.5 shrink-0 rounded-full', PIPELINE_NODE_STRIPE[data.nodeType])} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-[#f8fafc]">{data.title}</p>
      </div>
    </div>
  );
}

function GateHeader({ data }: { data: PipelineFlowData }) {
  return (
    <div className="flex items-start gap-2 px-4 pt-3">
      <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border border-[#a98427] bg-[#2a1f05] text-[#fbbf24]">
        <Check className="size-3.5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-[#fbbf24]">{data.gateLabel ?? data.title}</p>
        <p className="truncate text-[11px] text-[#7c89ad]">{data.title}</p>
      </div>
      {data.gateApproveLabel === undefined ? null : (
        <GatePill label={data.gateApproveLabel} scheduled={data.gateScheduled === true} />
      )}
    </div>
  );
}

function GateItems({ id, lines }: { id: string; lines: readonly PipelineGateLine[] }) {
  return (
    <div data-testid={`pipeline-node-gate-items-${id}`} className="space-y-0.5">
      {lines.map((line) => (
        <p key={line.key} className="flex items-center gap-1.5 text-[11px] leading-4 text-[#dbe4f6]">
          <span
            aria-hidden
            className={cn('shrink-0', line.mark === 'check' ? 'text-[#6ee7aa]' : 'text-[#f87171]')}
          >
            {line.mark === 'check' ? <Check className="size-3" /> : <X className="size-3" />}
          </span>
          <span className="truncate">{line.text}</span>
        </p>
      ))}
    </div>
  );
}

function NodeBody({ id, data, gate, external }: { id: string; data: PipelineFlowData; gate: boolean; external: boolean }) {
  const externalLabel = external ? data.externalLabel : undefined;
  return (
    <div className="space-y-1.5 px-4 pt-2 pb-3">
      {externalLabel === undefined ? null : (
        <span
          data-testid={`pipeline-node-external-${id}`}
          className="inline-flex rounded-full border border-dashed border-[#2b5a72] px-2 py-0.5 text-[10px] text-[#7dd3fc]"
        >
          {externalLabel}
        </span>
      )}
      {data.instructions === undefined ? null : <p className="line-clamp-2 text-[11px] leading-4 text-[#a8b6dc]">{data.instructions}</p>}
      {gate && data.gateSummary !== undefined ? (
        <p data-testid={`pipeline-node-gate-summary-${id}`} className="text-[11px] text-[#dbe4f6]">{data.gateSummary}</p>
      ) : null}
      {gate && data.gateLines !== undefined ? <GateItems id={id} lines={data.gateLines} /> : null}
      {gate && data.gateRejectHint !== undefined ? (
        <p className="text-[10px] font-medium text-[#fbbf24]/80">{data.gateRejectHint}</p>
      ) : null}
      {data.routineLabel === undefined ? null : <p className="text-[10px] text-[#7c89ad]">{data.routineLabel}</p>}
    </div>
  );
}

function NodeFooter({ data }: { data: PipelineFlowData }) {
  return (
    <div className="flex items-center justify-between gap-2 border-t border-[#1b2742] px-4 py-2">
      <span className="inline-flex max-w-36 items-center gap-1 truncate rounded-full border border-[#2a3850] bg-[#111a30] px-2 py-0.5 text-[10px] font-semibold text-[#8cb4ff]">
        {data.botRole}
      </span>
      <div className="flex items-center gap-1.5 text-[10px]">
        {data.claimed > 0 ? (
          <span className="rounded-full bg-warning-soft px-2 py-0.5 text-warning">{data.claimedLabel}</span>
        ) : null}
        <span className="rounded-full border border-[#2a3850] bg-[#111a30] px-2 py-0.5 text-[#a8b6dc]">{data.readyLabel}</span>
      </div>
    </div>
  );
}

function NodeUnderButtons({ id, data }: { id: string; data: PipelineFlowData }) {
  return (
    <>
      {data.onAddBefore ? <AddStepButton id={id} side="before" label={`${data.addBeforeLabel}: ${data.title}`} onPick={data.onAddBefore} /> : null}
      {data.onAddAfter ? <AddStepButton id={id} side="after" label={`${data.addAfterLabel}: ${data.title}`} onPick={data.onAddAfter} /> : null}
    </>
  );
}

function PipelineFlowCard({ id, data, selected }: NodeProps<PipelineFlowNode>) {
  const external = data.nodeType === 'review';
  const gate = data.nodeType === 'human_approval';
  const tint = PIPELINE_NODE_TINT[data.nodeType];
  return (
    <div
      data-testid={`pipeline-node-${id}`}
      data-external={external ? 'true' : undefined}
      data-gate={gate ? 'true' : undefined}
      className={cn(
        'relative w-65 rounded-2xl border text-left backdrop-blur-sm',
        tint.border,
        tint.fill,
        tint.glow,
        external && 'border-dashed',
        selected === true && 'ring-2 ring-accent',
      )}
    >
      <Handle type="target" position={Position.Left} />
      <RemoveButton id={id} data={data} />
      {gate ? <GateHeader data={data} /> : <StepHeader data={data} />}
      <NodeBody id={id} data={data} gate={gate} external={external} />
      <NodeFooter data={data} />
      <Handle type="source" position={Position.Right} />
      <NodeUnderButtons id={id} data={data} />
    </div>
  );
}

export const pipelineNodeTypes = { pipeline: PipelineFlowCard };
