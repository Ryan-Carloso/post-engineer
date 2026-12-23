'use client';

import Link from 'next/link';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { INPUT_CLASS } from '@/lib/ui';
import { useCopyText } from '@/lib/use-copy-text';
import { legacyPromptKind } from '@/lib/contracts/prompts';
import type { PersonaPipelineGraph, PipelineNode } from '@/lib/contracts/persona-pipeline';
import { useI18n } from '@/lib/i18n/provider';
import { buildMcpInstallSnippet } from '@/lib/mcp-install-prompt';
import { buildSetupRecipe, resolveStepRecipeContext } from '@/lib/setup-recipe';
import type { PromptSummary } from '@/lib/user-prompts-types';
import { cn } from '@/lib/utils';
import { PROMPT_KIND_LABEL_KEYS } from '@/app/recipes/components/user-prompt-form';
import { PIPELINE_NODE_LABEL } from './pipeline-node-meta';

interface PipelineConfigPanelProps {
  personaId?: string;
  personaName?: string;
  pipelineSlug?: string;
  templateSlug?: string | null;
  personaPrompts: PromptSummary[] | null;
  graph: PersonaPipelineGraph;
  selectedId: string | null;
  counts: Record<string, { ready: number; claimed: number }>;
  disabled: boolean;
  onChange: (id: string, patch: Partial<PipelineNode['config']>) => void;
  onRemove: (id: string) => void;
}

function NodePromptsSection({
  selected,
  personaId,
  templateSlug,
  personaPrompts,
}: {
  selected: PipelineNode;
  personaId?: string;
  templateSlug: string | null;
  personaPrompts: PromptSummary[] | null;
}) {
  const { t } = useI18n();
  if (personaPrompts === null) return null;
  const promptKind = resolveStepRecipeContext(selected, templateSlug).promptKind;
  const matches = personaPrompts.filter((prompt) => legacyPromptKind(prompt.kind) === promptKind);
  return (
    <div className="space-y-1.5" data-testid="pipeline-node-prompts">
      <p className="text-xxs font-semibold text-faint">
        {t('personaPipeline.nodePromptTitle')}
      </p>
      <p className="text-xs leading-4 text-faint">{t('personaPipeline.nodePromptHint')}</p>
      {matches.length === 0 ? (
        <p className="text-xs text-muted-text" data-testid="pipeline-node-prompts-empty">
          {t('personaPipeline.nodePromptEmpty', { kind: t(PROMPT_KIND_LABEL_KEYS[promptKind]) })}
        </p>
      ) : (
        <ul className="space-y-1">
          {matches.map((prompt) => (
            <li key={prompt.slug}>
              <Link
                href={`/recipes/${encodeURIComponent(prompt.slug)}`}
                data-testid={`pipeline-node-prompt-${prompt.slug}`}
                className="text-xs font-medium text-info hover:underline"
              >
                {prompt.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {personaId === undefined ? null : (
        <Link
          href={`/personas/${encodeURIComponent(personaId)}/prompts`}
          data-testid="pipeline-node-prompts-manage"
          className="inline-block text-xs font-medium text-info hover:underline"
        >
          {t('personaPipeline.nodePromptManage')}
        </Link>
      )}
    </div>
  );
}

const DARK_SWITCH_CLASS = 'data-[state=checked]:bg-success data-[state=unchecked]:bg-border';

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
  const { copied, copy } = useCopyText();
  const stepRecipe = personaId === undefined ? null : buildSetupRecipe({
    personaId,
    personaName: personaName === undefined ? personaId : personaName,
    ...resolveStepRecipeContext(selected, templateSlug ?? null),
    pipelineSlug: pipelineSlug ?? null,
    nodeId: selected.id,
    mcpInstallSnippet: buildMcpInstallSnippet(locale),
    locale,
  });
  if (stepRecipe === null) return null;
  return (
    <div className="space-y-2">
      <p className="text-xxs font-semibold text-faint">
        {t('personaPipeline.setupRecipeConnectAgent')}
      </p>
      <pre data-testid="pipeline-step-recipe" className="max-h-64 overflow-auto rounded-lg border border-border bg-secondary p-2 text-xxs leading-4 whitespace-pre-wrap text-code-foreground">
        {stepRecipe}
      </pre>
      <button
        type="button"
        data-testid="pipeline-copy-recipe"
        disabled={disabled}
        onClick={() => copy(stepRecipe)}
        className="text-xs font-medium text-info disabled:opacity-60"
      >
        {copied ? t('personaPipeline.setupRecipeCopied') : t('personaPipeline.setupRecipeCopy')}
      </button>
    </div>
  );
}

export function PipelineConfigPanel({ personaId, personaName, pipelineSlug, templateSlug, personaPrompts, graph, selectedId, counts, disabled, onChange, onRemove }: PipelineConfigPanelProps) {
  const { t } = useI18n();
  const selected = graph.nodes.find((node) => node.id === selectedId) ?? null;
  const queue = selected === null ? { ready: 0, claimed: 0 } : counts[selected.id] ?? { ready: 0, claimed: 0 };
  return (
    <aside
      data-testid="pipeline-config"
      className="absolute top-28 right-3 z-20 max-h-[calc(100%-8.5rem)] w-[calc(100%-1.5rem)] max-w-76 space-y-3 overflow-y-auto rounded-2xl border border-border bg-popover/95 p-4 text-code-foreground shadow-xl backdrop-blur max-sm:top-44 max-sm:max-h-[calc(100%-12rem)]"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground">{selected === null ? t('personaPipeline.nodeSettings') : t(PIPELINE_NODE_LABEL[selected.type])}</p>
        {selected !== null ? <Badge variant="dark-info">{t('personaPipeline.selected')}</Badge> : null}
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
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-muted-text">{t('personaPipeline.captions')}</span>
            <Switch
              checked={selected.config.captions}
              disabled={disabled}
              data-testid="pipeline-captions"
              className={DARK_SWITCH_CLASS}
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
                className={cn(INPUT_CLASS, 'mt-0')}
                value={selected.config.claimLeaseMinutes}
                disabled={disabled}
                data-testid="pipeline-lease"
                onChange={(event) => {
                  const minutes = Number(event.target.value);
                  if (Number.isInteger(minutes)) onChange(selected.id, { claimLeaseMinutes: minutes });
                }}
              />
              <span className="text-xs text-muted-text">{t('personaPipeline.minutes')}</span>
            </span>
          </label>
          <p className="text-xs leading-4 text-faint">{t('personaPipeline.claimLeaseHint')}</p>
          <NodePromptsSection
            selected={selected}
            personaId={personaId}
            templateSlug={templateSlug ?? null}
            personaPrompts={personaPrompts}
          />
          <NodeRecipeSection
            key={selected.id}
            selected={selected}
            personaId={personaId}
            personaName={personaName}
            pipelineSlug={pipelineSlug}
            templateSlug={templateSlug}
            disabled={disabled}
          />
          <div>
            <p className="text-xxs font-semibold text-faint">{t('personaPipeline.inThisNode')}</p>
            <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-text">
              <span>{t('personaPipeline.ready', { count: String(queue.ready) })}</span>
              <span>{t('personaPipeline.claimed', { count: String(queue.claimed) })}</span>
            </p>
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
