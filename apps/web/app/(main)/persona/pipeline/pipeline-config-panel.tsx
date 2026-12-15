'use client';

import { useState } from 'react';
import { SelectField } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import type { PersonaPipelineGraph, PipelineNode } from '@/lib/contracts/persona-pipeline';
import { useI18n } from '@/lib/i18n/provider';
import { buildMcpInstallSnippet } from '@/lib/mcp-install-prompt';
import { buildSetupRecipe, resolveStepRecipeContext } from '@/lib/setup-recipe';
import { cn } from '@/lib/utils';
import { PIPELINE_NODE_LABEL } from './pipeline-node-meta';

interface PipelineConfigPanelProps {
  personaId?: string;
  personaName?: string;
  pipelineSlug?: string;
  templateSlug?: string | null;
  graph: PersonaPipelineGraph;
  selectedId: string | null;
  counts: Record<string, { ready: number; claimed: number }>;
  disabled: boolean;
  onChange: (id: string, patch: Partial<PipelineNode['config']>) => void;
  onRejectTarget: (id: string, targetId: string | null) => void;
  onRemove: (id: string) => void;
}

const DARK_INPUT_CLASS =
  'mt-1.5 w-full rounded-lg border border-[#2a3850] bg-[#101830] px-3 py-2 text-sm text-[#f8fafc] placeholder:text-[#7c89ad] transition-colors focus:border-[#60a5fa] focus:outline-none focus:ring-2 focus:ring-[#60a5fa]/20';
const DARK_SELECT_CLASS =
  'mt-1.5 border-[#2a3850] bg-[#101830] text-[#f8fafc] focus:border-[#60a5fa] focus:ring-[#60a5fa]/20';
const DARK_SWITCH_CLASS = 'data-[state=checked]:bg-[#22c55e] data-[state=unchecked]:bg-[#2a3850]';

function NodeRecipeSection({
  selected,
  personaId,
  personaName,
  pipelineSlug,
  templateSlug,
  disabled,
}: {
  selected: PipelineNode;
  personaId?: string;
  personaName?: string;
  pipelineSlug?: string;
  templateSlug?: string | null;
  disabled: boolean;
}) {
  const { t, locale } = useI18n();
  const [copied, setCopied] = useState(false);
  if (selected.type === 'human_approval') {
    return (
      <p data-testid="pipeline-gate-note" className="text-[11px] leading-4 text-[#a8b6dc]">
        {t('personaPipeline.setupRecipeGateOwnerOnly')}
      </p>
    );
  }
  if (personaId === undefined) return null;
  const stepRecipe = buildSetupRecipe({
    personaId,
    personaName: personaName === undefined ? personaId : personaName,
    ...resolveStepRecipeContext(selected, templateSlug ?? null),
    pipelineSlug: pipelineSlug ?? null,
    nodeId: selected.id,
    mcpInstallSnippet: buildMcpInstallSnippet(locale),
    locale,
  });
  return (
    <div className="space-y-2">
      <p className="text-[10px] font-semibold tracking-[0.16em] text-[#7c89ad] uppercase">
        {t('personaPipeline.setupRecipeConnectAgent')}
      </p>
      <pre data-testid="pipeline-step-recipe" className="max-h-64 overflow-auto rounded-lg border border-[#2a3850] bg-[#101830] p-2 text-[10px] leading-4 whitespace-pre-wrap text-[#dbe4f6]">
        {stepRecipe}
      </pre>
      <button
        type="button"
        data-testid="pipeline-copy-recipe"
        disabled={disabled}
        onClick={() => {
          void navigator.clipboard?.writeText(stepRecipe).then(() => setCopied(true));
        }}
        className="text-[11px] font-medium text-[#8cb4ff] disabled:opacity-60"
      >
        {copied ? t('personaPipeline.setupRecipeCopied') : t('personaPipeline.setupRecipeCopy')}
      </button>
    </div>
  );
}

export function PipelineConfigPanel({ personaId, personaName, pipelineSlug, templateSlug, graph, selectedId, counts, disabled, onChange, onRejectTarget, onRemove }: PipelineConfigPanelProps) {
  const { t } = useI18n();
  const selected = graph.nodes.find((node) => node.id === selectedId) ?? null;
  const queue = selected === null ? { ready: 0, claimed: 0 } : counts[selected.id] ?? { ready: 0, claimed: 0 };
  return (
    <aside
      data-testid="pipeline-config"
      className="absolute top-28 right-3 z-20 max-h-[calc(100%-8.5rem)] w-76 max-w-[calc(100%-1.5rem)] space-y-3 overflow-y-auto rounded-2xl border border-[#2a3850] bg-[#0c1122]/96 p-4 text-[#dbe4f6] shadow-[0_28px_70px_-24px_rgba(0,0,0,0.9)] backdrop-blur max-sm:top-44 max-sm:max-h-[calc(100%-12rem)]"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-[#f8fafc]">{selected === null ? t('personaPipeline.nodeSettings') : t(PIPELINE_NODE_LABEL[selected.type])}</p>
        {selected !== null ? <span className="rounded-full bg-[#60a5fa]/15 px-2 py-0.5 text-[10px] font-semibold text-[#8cb4ff]">{t('personaPipeline.selected')}</span> : null}
      </div>
      {selected === null ? <p className="text-sm text-[#a8b6dc]">{t('personaPipeline.selectHint')}</p> : (
        <div className="space-y-3">
          <label className="block text-[11px] font-medium text-[#a8b6dc]">
            {t('personaPipeline.botRole')}
            <input
              className={DARK_INPUT_CLASS}
              value={selected.config.botRole}
              disabled={disabled}
              data-testid="pipeline-bot-role"
              onChange={(event) => onChange(selected.id, { botRole: event.target.value })}
            />
          </label>
          <label className="block text-[11px] font-medium text-[#a8b6dc]">
            {t('personaPipeline.tool')}
            <input
              className={DARK_INPUT_CLASS}
              value={selected.config.tool}
              disabled={disabled}
              data-testid="pipeline-tool"
              onChange={(event) => onChange(selected.id, { tool: event.target.value })}
            />
          </label>
          {selected.type === 'human_approval' ? (
            <div className="space-y-1.5">
              <span className="text-[11px] font-medium text-[#a8b6dc]">{t('personaPipeline.rejectTarget')}</span>
              <SelectField
                value={selected.config.rejectTargetId ?? ''}
                disabled={disabled}
                data-testid="pipeline-reject-target"
                aria-label={t('personaPipeline.rejectTarget')}
                className={DARK_SELECT_CLASS}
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
            <span className="text-[11px] font-medium text-[#a8b6dc]">{t('personaPipeline.captions')}</span>
            <Switch
              checked={selected.config.captions}
              disabled={disabled}
              data-testid="pipeline-captions"
              className={DARK_SWITCH_CLASS}
              onCheckedChange={(checked) => onChange(selected.id, { captions: checked })}
            />
          </div>
          <label className="block text-[11px] font-medium text-[#a8b6dc]">
            {t('personaPipeline.claimLease')}
            <span className="mt-1.5 flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={1440}
                className={cn(DARK_INPUT_CLASS, 'mt-0')}
                value={selected.config.claimLeaseMinutes}
                disabled={disabled}
                data-testid="pipeline-lease"
                onChange={(event) => {
                  const minutes = Number(event.target.value);
                  if (Number.isInteger(minutes)) onChange(selected.id, { claimLeaseMinutes: minutes });
                }}
              />
              <span className="text-[11px] text-[#a8b6dc]">{t('personaPipeline.minutes')}</span>
            </span>
          </label>
          <p className="text-[11px] leading-4 text-[#7c89ad]">{t('personaPipeline.claimLeaseHint')}</p>
          <NodeRecipeSection
            selected={selected}
            personaId={personaId}
            personaName={personaName}
            pipelineSlug={pipelineSlug}
            templateSlug={templateSlug}
            disabled={disabled}
          />
          <div>
            <p className="text-[10px] font-semibold tracking-[0.16em] text-[#7c89ad] uppercase">{t('personaPipeline.inThisNode')}</p>
            <p className="mt-1 text-[11px] text-[#a8b6dc]">{t('personaPipeline.ready', { count: String(queue.ready) })} · {t('personaPipeline.claimed', { count: String(queue.claimed) })}</p>
          </div>
          <button
            type="button"
            disabled={disabled}
            data-testid="pipeline-remove-node"
            onClick={() => onRemove(selected.id)}
            className="text-[11px] font-medium text-[#f87171] disabled:opacity-60"
          >
            {t('personaPipeline.removeNode')}
          </button>
        </div>
      )}
    </aside>
  );
}
