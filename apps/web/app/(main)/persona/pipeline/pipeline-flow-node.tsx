'use client';

import { Handle, NodeResizeControl, Position, type Node, type NodeProps } from '@xyflow/react';
import { Check, Plus, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import { PipelineAddMenu } from './pipeline-add-menu';
import { PIPELINE_NODE_HEX, PIPELINE_NODE_STRIPE, PIPELINE_NODE_TINT } from './pipeline-node-meta';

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
  width?: number;
  height?: number;
  onResize?: (width: number, height: number) => void;
  sourceSides?: readonly string[];
  targetSides?: readonly string[];
}

export type PipelineFlowNode = Node<PipelineFlowData, 'pipeline'>;

const ROUND_BUTTON =
  'nodrag nopan absolute grid size-6 min-h-0 place-items-center rounded-full border border-[#2a3850] bg-[#0c1122]/80 text-[#a8b6dc] opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100';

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
        <Plus className="size-3" aria-hidden />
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
      <X className="size-3" aria-hidden />
    </button>
  );
}

function GatePill({ label }: { label: string }) {
  return (
    <span
      className={cn(
        'shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold',
        'border border-[rgba(234,179,8,0.3)] bg-[rgba(234,179,8,0.1)] text-[#f5d489]',
      )}
    >
      {label}
    </span>
  );
}

function StepHeader({ id, data }: { id: string; data: PipelineFlowData }) {
  return (
    <div className="flex items-start gap-2 px-4 pt-3">
      <span aria-hidden className={cn('mt-1.5 size-2.5 shrink-0 rounded-full', PIPELINE_NODE_STRIPE[data.nodeType])} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-[#f8fafc]">{data.title}</p>
      </div>
      {data.nodeType === 'review' && data.externalLabel !== undefined ? (
        <span
          data-testid={`pipeline-node-external-${id}`}
          className="shrink-0 rounded-full border border-[rgba(34,211,238,0.3)] bg-[rgba(34,211,238,0.1)] px-2 py-0.5 text-[10px] font-semibold text-[#7dd3e8]"
        >
          {data.externalLabel}
        </span>
      ) : null}
    </div>
  );
}

function GateHeader({ data }: { data: PipelineFlowData }) {
  return (
    <div className="px-4 pt-3">
      <div className="flex items-start gap-2">
        <span aria-hidden className="mt-[7px] size-2.5 shrink-0 rounded-full bg-[#eab308]" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-[#fbbf24]">{data.gateLabel ?? data.title}</p>
        </div>
        {data.gateApproveLabel === undefined ? null : (
          <GatePill label={data.gateApproveLabel} />
        )}
      </div>
      <p className="mt-0.5 truncate text-[11px] leading-4 text-[#8fa0bd]">{data.title}</p>
    </div>
  );
}

function GateItems({ id, lines }: { id: string; lines: readonly PipelineGateLine[] }) {
  return (
    <div data-testid={`pipeline-node-gate-items-${id}`} className="space-y-0.5">
      {lines.map((line) => (
        <p key={line.key} className="flex items-center gap-1.5 text-[11.5px] leading-[18px] text-[#dbe4f6]">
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

function NodeBody({ id, data, gate }: { id: string; data: PipelineFlowData; gate: boolean }) {
  return (
    <div className="space-y-1.5 px-4 pt-2 pb-3">
      {data.instructions === undefined ? null : (
        <p className="line-clamp-4 text-[12px] leading-[19px] text-[#b6c2d4]">
          {data.instructions.split(/(\s+)/).map((part, index) =>
            /(?:https?:\/\/|drive\.google\.com|buffer\.com|docs\.google\.com)/.test(part) ? (
              <span key={index} className="text-[#7cb0ff]">{part}</span>
            ) : (
              part
            ),
          )}
        </p>
      )}
      {gate && data.gateSummary !== undefined ? (
        <p data-testid={`pipeline-node-gate-summary-${id}`} className="text-[11px] text-[#dbe4f6]">{data.gateSummary}</p>
      ) : null}
      {gate && data.gateLines !== undefined ? <GateItems id={id} lines={data.gateLines} /> : null}
      {gate && data.gateRejectHint !== undefined ? (
        <p className="text-[11px] font-medium text-[#fbbf24]/80">{data.gateRejectHint}</p>
      ) : null}
    </div>
  );
}

function NodeFooter({ data }: { data: PipelineFlowData }) {
  return (
    <div className="flex items-center justify-between gap-2 border-t border-[#1a2438] px-4 py-2">
      <span className="min-w-0 truncate text-xs text-[#a5b3c9]">{data.routineLabel}</span>
      <div className="flex shrink-0 items-center gap-1.5 text-xs">
        {data.claimed > 0 ? (
          <span className="rounded-full bg-warning-soft px-2 py-0.5 text-warning">{data.claimedLabel}</span>
        ) : null}
        <span className="max-w-36 truncate font-semibold" style={{ color: PIPELINE_NODE_HEX[data.nodeType] }}>{data.botRole}</span>
        <span className="text-[#98a2b3]">{data.readyLabel}</span>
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

function TargetHandles({ data }: { data: PipelineFlowNode['data'] }) {
  const color = PIPELINE_NODE_HEX[data.nodeType];
  return (
    <>
      {data.targetSides === undefined || data.targetSides.includes('left') ? (
        <Handle type="target" position={Position.Left} style={{ borderColor: color }} />
      ) : null}
      {data.targetSides?.includes('top') ? (
        <Handle id="top" type="target" position={Position.Top} style={{ borderColor: color }} />
      ) : null}
      {data.targetSides?.includes('bottom') ? (
        <Handle id="bottom" type="target" position={Position.Bottom} style={{ borderColor: color }} />
      ) : null}
      {data.targetSides?.includes('right') ? (
        <Handle id="right" type="target" position={Position.Right} style={{ borderColor: color }} />
      ) : null}
    </>
  );
}

function SourceHandles({ data }: { data: PipelineFlowNode['data'] }) {
  const color = PIPELINE_NODE_HEX[data.nodeType];
  return (
    <>
      {data.sourceSides === undefined || data.sourceSides.includes('right') ? (
        <Handle type="source" position={Position.Right} style={{ borderColor: color }} />
      ) : null}
      {data.sourceSides?.includes('bottom') ? (
        <Handle id="bottom" type="source" position={Position.Bottom} style={{ borderColor: color }} />
      ) : null}
      {data.sourceSides?.includes('top') ? (
        <Handle id="top" type="source" position={Position.Top} style={{ borderColor: color }} />
      ) : null}
      {data.sourceSides?.includes('left') ? (
        <Handle id="left" type="source" position={Position.Left} style={{ borderColor: color }} />
      ) : null}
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
      style={data.width === undefined ? undefined : { width: data.width, minHeight: data.height }}
      className={cn(
        'group relative rounded-2xl border text-left backdrop-blur-sm',
        data.width === undefined && 'w-65',
        tint.border,
        tint.fill,
        tint.glow,
        external && 'border-dashed',
        selected === true && 'ring-2 ring-accent [&_.nodrag]:opacity-100',
      )}
    >
      <TargetHandles data={data} />
      <RemoveButton id={id} data={data} />
      {gate ? <GateHeader data={data} /> : <StepHeader id={id} data={data} />}
      <NodeBody id={id} data={data} gate={gate} />
      <NodeFooter data={data} />
      <SourceHandles data={data} />
      {data.onResize === undefined ? null : (
        <NodeResizeControl
          className="nodrag opacity-0 transition-opacity group-hover:opacity-100"
          minWidth={200}
          maxWidth={560}
          minHeight={90}
          maxHeight={720}
          onResizeEnd={(_event, params) => data.onResize?.(params.width, params.height)}
          style={{ width: 10, height: 10, background: '#0c1122', border: '1px solid #2a3850', borderRadius: 3 }}
        />
      )}
      <NodeUnderButtons id={id} data={data} />
    </div>
  );
}

export const pipelineNodeTypes = { pipeline: PipelineFlowCard };
