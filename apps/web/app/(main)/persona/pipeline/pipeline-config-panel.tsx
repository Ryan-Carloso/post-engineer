'use client';

import { SelectField } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type { PersonaPipelineGraph, PipelineNode } from '@/lib/contracts/persona-pipeline';
import { useI18n } from '@/lib/i18n/provider';
import { INPUT_CLASS } from '@/lib/ui';
import { PIPELINE_NODE_LABEL } from './pipeline-node-meta';

interface PipelineConfigPanelProps {
  graph: PersonaPipelineGraph;
  selectedId: string | null;
  counts: Record<string, { ready: number; claimed: number }>;
  disabled: boolean;
  onChange: (id: string, patch: Partial<PipelineNode['config']>) => void;
  onRejectTarget: (id: string, targetId: string | null) => void;
  onRemove: (id: string) => void;
}

export function PipelineConfigPanel({ graph, selectedId, counts, disabled, onChange, onRejectTarget, onRemove }: PipelineConfigPanelProps) {
  const { t } = useI18n();
  const selected = graph.nodes.find((node) => node.id === selectedId) ?? null;
  const queue = selected === null ? { ready: 0, claimed: 0 } : counts[selected.id] ?? { ready: 0, claimed: 0 };
  return (
    <aside className="w-64 shrink-0 space-y-4 rounded-2xl border border-line bg-card p-4" data-testid="pipeline-config">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-ink">{selected === null ? t('personaPipeline.nodeSettings') : t(PIPELINE_NODE_LABEL[selected.type])}</p>
        {selected !== null ? <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] text-accent">{t('personaPipeline.selected')}</span> : null}
      </div>
      {selected === null ? <p className="text-sm text-muted-text">{t('personaPipeline.selectHint')}</p> : (
        <div className="space-y-3">
          <label className="block text-xs font-medium text-muted-text">
            {t('personaPipeline.botRole')}
            <input
              className={INPUT_CLASS}
              value={selected.config.botRole}
              disabled={disabled}
              data-testid="pipeline-bot-role"
              onChange={(event) => onChange(selected.id, { botRole: event.target.value })}
            />
          </label>
          <label className="block text-xs font-medium text-muted-text">
            {t('personaPipeline.tool')}
            <input
              className={INPUT_CLASS}
              value={selected.config.tool}
              disabled={disabled}
              data-testid="pipeline-tool"
              onChange={(event) => onChange(selected.id, { tool: event.target.value })}
            />
          </label>
          {selected.type === 'human_approval' ? (
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-muted-text">{t('personaPipeline.rejectTarget')}</span>
              <SelectField
                value={selected.config.rejectTargetId ?? ''}
                disabled={disabled}
                data-testid="pipeline-reject-target"
                aria-label={t('personaPipeline.rejectTarget')}
                options={[
                  { value: '', label: t('personaPipeline.rejectNone') },
                  ...graph.nodes
                    .filter((node) => node.id !== selected.id)
                    .map((node) => ({ value: node.id, label: t(PIPELINE_NODE_LABEL[node.type]) })),
                ]}
                onValueChange={(value) => onRejectTarget(selected.id, value === '' ? null : value)}
              />
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-muted-text">{t('personaPipeline.captions')}</span>
            <Switch
              checked={selected.config.captions}
              disabled={disabled}
              data-testid="pipeline-captions"
              onCheckedChange={(checked) => onChange(selected.id, { captions: checked })}
            />
          </div>
          <label className="block text-xs font-medium text-muted-text">
            {t('personaPipeline.claimLease')}
            <span className="mt-1.5 flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={1440}
                className={INPUT_CLASS}
                value={selected.config.claimLeaseMinutes}
                disabled={disabled}
                data-testid="pipeline-lease"
                onChange={(event) => {
                  const minutes = Number(event.target.value);
                  if (Number.isInteger(minutes)) onChange(selected.id, { claimLeaseMinutes: minutes });
                }}
              />
              <span className="text-xs">{t('personaPipeline.minutes')}</span>
            </span>
          </label>
          <p className="text-xs leading-5 text-muted-text">{t('personaPipeline.claimLeaseHint')}</p>
          <div>
            <p className="text-[11px] font-semibold tracking-[0.16em] text-muted-text uppercase">{t('personaPipeline.inThisNode')}</p>
            <p className="mt-1 text-xs text-muted-text">{t('personaPipeline.ready', { count: String(queue.ready) })} · {t('personaPipeline.claimed', { count: String(queue.claimed) })}</p>
          </div>
          <button
            type="button"
            disabled={disabled}
            data-testid="pipeline-remove-node"
            onClick={() => onRemove(selected.id)}
            className="text-xs font-medium text-destructive disabled:opacity-60"
          >
            {t('personaPipeline.removeNode')}
          </button>
        </div>
      )}
    </aside>
  );
}
