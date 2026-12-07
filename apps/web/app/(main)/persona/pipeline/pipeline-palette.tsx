'use client';

import { PIPELINE_NODE_TYPES, type PipelineNodeType } from '@/lib/contracts/persona-pipeline';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { DRAG_TYPE } from './pipeline-canvas';
import { PIPELINE_NODE_STRIPE } from './pipeline-flow-node';

const LABEL: Record<PipelineNodeType, TranslationKey> = {
  ideas: 'personaPipeline.nodeIdeas',
  script: 'personaPipeline.nodeScript',
  human_approval: 'personaPipeline.nodeHumanApproval',
  generate: 'personaPipeline.nodeGenerate',
  edit: 'personaPipeline.nodeEdit',
  schedule: 'personaPipeline.nodeSchedule',
};

export function PipelinePalette({ disabled, onAdd }: { disabled: boolean; onAdd: (type: PipelineNodeType) => void }) {
  const { t } = useI18n();
  return (
    <aside className="w-full shrink-0 space-y-3 lg:w-52" data-testid="pipeline-palette">
      <div>
        <p className="text-xs font-semibold tracking-[0.16em] text-muted-text uppercase">{t('personaPipeline.paletteTitle')}</p>
        <p className="text-xs text-muted-text">{t('personaPipeline.paletteHint')}</p>
      </div>
      <div className="flex flex-wrap gap-2 lg:flex-col">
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
            className="flex min-h-11 items-center gap-2 rounded-xl border border-line bg-card px-3 py-2 text-left text-sm text-ink disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className={`size-2.5 rounded-full ${PIPELINE_NODE_STRIPE[type]}`} />
            {t(LABEL[type])}
          </button>
        ))}
      </div>
    </aside>
  );
}

export const PIPELINE_NODE_LABEL = LABEL;
