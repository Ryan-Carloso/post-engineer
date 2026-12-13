'use client';

import { cn } from '@/lib/utils';
import type { PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import { PIPELINE_NODE_STRIPE } from './pipeline-node-meta';

export interface PipelinePaletteItem {
  type: PipelineNodeType;
  label: string;
}

interface PipelinePaletteProps {
  title: string;
  hint: string;
  groupLabel: string;
  items: readonly PipelinePaletteItem[];
  disabled: boolean;
  onAdd: (type: PipelineNodeType) => void;
}

export function PipelinePalette({ title, hint, groupLabel, items, disabled, onAdd }: PipelinePaletteProps) {
  return (
    <aside
      data-testid="pipeline-palette"
      className="w-full rounded-2xl border border-[#2a3850] bg-[#080c1a]/82 p-3 shadow-[0_24px_60px_-32px_rgba(0,0,0,0.9)] backdrop-blur"
    >
      <p className="text-[13px] font-semibold text-[#f8fafc]">{title}</p>
      <p className="mt-0.5 mb-2.5 text-[10px] leading-4 text-[#7c89ad]">{hint}</p>
      <div role="group" aria-label={groupLabel} className="space-y-1.5">
        {items.map((item) => (
          <button
            key={item.type}
            type="button"
            data-testid={`pipeline-palette-add-${item.type}`}
            disabled={disabled}
            onClick={() => onAdd(item.type)}
            className={cn(
              'flex min-h-9 w-full items-center gap-2 rounded-full border border-[#2a3850] bg-[#111a30]/80 px-3 text-left text-[12px] font-medium text-[#dbe4f6] transition-colors',
              'hover:border-[#60a5fa] hover:bg-[#152340] hover:text-[#f8fafc] disabled:cursor-not-allowed disabled:opacity-50',
            )}
          >
            <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', PIPELINE_NODE_STRIPE[item.type])} />
            <span className="truncate">{item.label}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}
