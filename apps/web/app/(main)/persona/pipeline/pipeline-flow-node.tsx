'use client';

import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Plus, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import { PipelineAddMenu } from './pipeline-add-menu';
import { PIPELINE_NODE_STRIPE } from './pipeline-node-meta';

interface PipelineFlowData extends Record<string, unknown> {
  nodeType: PipelineNodeType;
  title: string;
  botRole: string;
  readyLabel: string;
  claimedLabel: string;
  claimed: number;
  externalLabel?: string;
  removeLabel?: string;
  onRemove?: () => void;
  addBeforeLabel?: string;
  onAddBefore?: (type: PipelineNodeType) => void;
  addAfterLabel?: string;
  onAddAfter?: (type: PipelineNodeType) => void;
}

export type PipelineFlowNode = Node<PipelineFlowData, 'pipeline'>;

const ROUND_BUTTON = 'nodrag nopan absolute grid size-8 place-items-center rounded-full border border-line bg-card text-muted-text shadow-sm';

function AddStepButton({ id, side, label, onPick }: { id: string; side: 'before' | 'after'; label: string; onPick: (type: PipelineNodeType) => void }) {
  return (
    <PipelineAddMenu onPick={onPick}>
      <button
        type="button"
        aria-label={label}
        title={label}
        data-testid={`pipeline-node-add-${side}-${id}`}
        onClick={(event) => event.stopPropagation()}
        className={cn(ROUND_BUTTON, '-bottom-5 hover:text-accent', side === 'before' ? '-left-3' : '-right-3')}
      >
        <Plus className="size-4" aria-hidden />
      </button>
    </PipelineAddMenu>
  );
}

function PipelineFlowCard({ id, data, selected }: NodeProps<PipelineFlowNode>) {
  const external = data.nodeType === 'review';
  const externalAttr = external ? 'true' : undefined;
  const borderClass = external ? 'border-dashed border-muted-text' : 'border-line';
  const showExternalChip = external && data.externalLabel !== undefined;
  return (
    <div
      data-testid={`pipeline-node-${id}`}
      data-external={externalAttr}
      className={cn('relative w-52 rounded-xl border bg-card text-left shadow-sm', borderClass, selected === true && 'ring-2 ring-accent')}
    >
      <div className={cn('h-1.5 rounded-t-xl', PIPELINE_NODE_STRIPE[data.nodeType])} />
      {data.onRemove ? (
        <button
          type="button"
          aria-label={`${data.removeLabel}: ${data.title}`}
          title={data.removeLabel}
          data-testid={`pipeline-node-remove-${id}`}
          onClick={(event) => {
            event.stopPropagation();
            data.onRemove?.();
          }}
          className={cn(ROUND_BUTTON, '-top-3 -right-3 hover:text-destructive')}
        >
          <X className="size-4" aria-hidden />
        </button>
      ) : null}
      <Handle type="target" position={Position.Left} />
      <div className="space-y-2 px-3 py-2.5">
        <div>
          <p className="text-sm font-semibold text-ink">{data.title}</p>
          <p className="text-xs text-muted-text">{data.botRole}</p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          {showExternalChip ? (
            <span
              data-testid={`pipeline-node-external-${id}`}
              className="rounded-full border border-dashed border-muted-text px-2 py-0.5 text-muted-text"
            >
              {data.externalLabel}
            </span>
          ) : null}
          <span className="rounded-full bg-muted px-2 py-0.5 text-muted-text">{data.readyLabel}</span>
          {data.claimed > 0 ? (
            <span className="rounded-full bg-warning-soft px-2 py-0.5 text-warning">{data.claimedLabel}</span>
          ) : null}
        </div>
      </div>
      <Handle type="source" position={Position.Right} />
      {data.onAddBefore ? <AddStepButton id={id} side="before" label={`${data.addBeforeLabel}: ${data.title}`} onPick={data.onAddBefore} /> : null}
      {data.onAddAfter ? <AddStepButton id={id} side="after" label={`${data.addAfterLabel}: ${data.title}`} onPick={data.onAddAfter} /> : null}
    </div>
  );
}

export const pipelineNodeTypes = { pipeline: PipelineFlowCard };
