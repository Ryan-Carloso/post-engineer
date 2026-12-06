'use client';

import { PIPELINE_NODE_TYPES, type PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { DRAG_TYPE } from './pipeline-canvas';

const LABEL: Record<PipelineNodeType, TranslationKey> = {
  ideas: 'personaPipeline.nodeIdeas',
  script: 'personaPipeline.nodeScript',
  human_approval: 'personaPipeline.nodeHumanApproval',
  generate: 'personaPipeline.nodeGenerate',
  edit: 'personaPipeline.nodeEdit',
  schedule: 'personaPipeline.nodeSchedule',
};

const STRIPE: Record<PipelineNodeType, string> = {
  ideas: 'bg-violet-500',
  script: 'bg-sky-500',
  human_approval: 'bg-amber-400',
  generate: 'bg-rose-500',
  edit: 'bg-blue-600',
  schedule: 'bg-emerald-500',
};

export function PipelinePalette({ disabled, onAdd }: { disabled: boolean; onAdd: (type: PipelineNodeType) => void }) {
  const { t } = useI18n();
  return (
    <aside className="w-52 shrink-0 space-y-3" data-testid="pipeline-palette">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-text">{t('personaPipeline.paletteTitle')}</p>
        <p className="text-xs text-muted-text">{t('personaPipeline.paletteHint')}</p>
      </div>
      <div className="space-y-2">
        {PIPELINE_NODE_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            draggable={!disabled}
            disabled={disabled}
            data-testid={`pipeline-palette-${type}`}
            onDragStart={(event) => {
              event.dataTransfer.setData(DRAG_TYPE, type);
              event.dataTransfer.effectAllowed = 'move';
            }}
            onClick={() => onAdd(type)}
            className="flex w-full items-center gap-2 rounded-xl border border-line bg-card px-3 py-2 text-left text-sm text-ink disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className={`size-2.5 rounded-full ${STRIPE[type]}`} />
            {t(LABEL[type])}
          </button>
        ))}
      </div>
    </aside>
  );
}

export const PIPELINE_NODE_LABEL = LABEL;
