'use client';

import { useState, type ComponentType, type ReactNode } from 'react';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { buildAgentSetupPrompt, buildInstallPrompt, type AgentSetupPromptId } from '@/lib/mcp-install-prompt';
import { useCopyText } from '@/lib/use-copy-text';
import { whatsappUrl } from '@/lib/public-links';
import { Button } from '@/components/ui/button';
import { AgentIcon, type AgentId } from '@/components/ui/agent-logos';
import { cn } from '@/lib/utils';
import {
  AccountsIcon,
  CalendarIcon,
  ComposeIcon,
  ExternalLinkIcon,
  GlobeIcon,
  HistoryIcon,
  ImageIcon,
  KeyIcon,
  SparklesIcon,
  UploadIcon,
} from '@/lib/ui';

interface McpToolCard {
  id: string;
  actions: readonly string[];
  descKey: TranslationKey;
  Icon: ComponentType;
}

const MCP_TOOL_CARDS: McpToolCard[] = [
  { id: 'publish_video', actions: ['from_file', 'create_upload', 'complete_upload', 'publish_upload', 'publish_existing'], descKey: 'apiKeys.toolDescPublishVideo', Icon: UploadIcon },
  { id: 'personas', actions: ['list', 'get', 'get_pipeline'], descKey: 'apiKeys.toolDescPersonas', Icon: SparklesIcon },
  { id: 'personas_write', actions: ['create', 'update', 'delete', 'set_pipeline'], descKey: 'apiKeys.toolDescPersonasWrite', Icon: SparklesIcon },
  { id: 'persona_media', actions: ['get_card', 'render_prompt'], descKey: 'apiKeys.toolDescPersonaMedia', Icon: ImageIcon },
  { id: 'persona_bible', actions: ['get'], descKey: 'apiKeys.toolDescPersonaBible', Icon: SparklesIcon },
  { id: 'persona_bible_write', actions: ['set'], descKey: 'apiKeys.toolDescPersonaBibleWrite', Icon: SparklesIcon },
  { id: 'persona_memory', actions: ['context', 'list'], descKey: 'apiKeys.toolDescPersonaMemory', Icon: SparklesIcon },
  { id: 'persona_memory_write', actions: ['add', 'update', 'delete'], descKey: 'apiKeys.toolDescPersonaMemoryWrite', Icon: SparklesIcon },
  { id: 'accounts', actions: ['list', 'get_persona_publishing', 'list_boards'], descKey: 'apiKeys.toolDescAccounts', Icon: AccountsIcon },
  { id: 'accounts_write', actions: ['connect', 'disconnect', 'set_persona_publishing'], descKey: 'apiKeys.toolDescAccountsWrite', Icon: AccountsIcon },
  { id: 'tool_config', actions: ['get'], descKey: 'apiKeys.toolDescToolConfig', Icon: KeyIcon },
  { id: 'tool_config_write', actions: ['save'], descKey: 'apiKeys.toolDescToolConfigWrite', Icon: KeyIcon },
  { id: 'schedules', actions: ['list', 'get_slot'], descKey: 'apiKeys.toolDescSchedules', Icon: CalendarIcon },
  { id: 'schedules_write', actions: ['cancel', 'update_slot_title', 'delete_slot', 'retry_slot', 'retry_dispatch', 'replace_media', 'resync_native'], descKey: 'apiKeys.toolDescSchedulesWrite', Icon: CalendarIcon },
  { id: 'posts', actions: ['list', 'get'], descKey: 'apiKeys.toolDescPosts', Icon: ExternalLinkIcon },
  { id: 'insights', actions: ['post_metrics', 'last_day', 'retention_curve', 'publish_failures'], descKey: 'apiKeys.toolDescInsights', Icon: HistoryIcon },
  { id: 'scripts', actions: ['list', 'get'], descKey: 'apiKeys.toolDescScripts', Icon: ComposeIcon },
  { id: 'scripts_write', actions: ['create', 'review', 'next', 'release'], descKey: 'apiKeys.toolDescScriptsWrite', Icon: ComposeIcon },
  { id: 'experiments', actions: ['results'], descKey: 'apiKeys.toolDescExperiments', Icon: ComposeIcon },
  { id: 'prompts', actions: ['list', 'get', 'versions', 'personas'], descKey: 'apiKeys.toolDescPrompts', Icon: GlobeIcon },
  { id: 'prompts_write', actions: ['create', 'update', 'delete', 'restore', 'link_personas'], descKey: 'apiKeys.toolDescPromptsWrite', Icon: GlobeIcon },
  { id: 'pipeline_posts', actions: ['queue'], descKey: 'apiKeys.toolDescPipelinePosts', Icon: ComposeIcon },
  { id: 'pipeline_posts_write', actions: ['enqueue', 'claim', 'submit'], descKey: 'apiKeys.toolDescPipelinePostsWrite', Icon: ComposeIcon },
  { id: 'live', actions: ['get'], descKey: 'apiKeys.toolDescLive', Icon: GlobeIcon },
  { id: 'live_write', actions: ['create', 'end', 'pairing_code'], descKey: 'apiKeys.toolDescLiveWrite', Icon: GlobeIcon },
];

interface McpAgentOption {
  id: string;
  agent: AgentId;
  labelKey: TranslationKey;
  hintKey: TranslationKey;
  iconClass: string;
  promptId?: AgentSetupPromptId;
}

const MCP_AGENT_OPTIONS: readonly McpAgentOption[] = [
  { id: 'gpt_remote_mcp', agent: 'openai', labelKey: 'apiKeys.agentSetupGptRemoteMcp', hintKey: 'apiKeys.agentSetupHintGptRemoteMcp', iconClass: 'text-[#10a37f]' },
  { id: 'grok_remote_mcp', agent: 'grok', labelKey: 'apiKeys.agentSetupGrokRemoteMcp', hintKey: 'apiKeys.agentSetupHintGrokRemoteMcp', iconClass: 'text-ink' },
  { id: 'claude_code', agent: 'claude', labelKey: 'apiKeys.agentSetupClaudeCode', hintKey: 'apiKeys.agentSetupHintClaudeCode', iconClass: 'text-[#D97757]', promptId: 'claude_code' },
  { id: 'muse_code', agent: 'muse', labelKey: 'apiKeys.agentSetupMuseCode', hintKey: 'apiKeys.agentSetupHintMuseCode', iconClass: 'text-[#0082fb]', promptId: 'muse_code' },
  { id: 'opencode', agent: 'opencode', labelKey: 'apiKeys.agentSetupOpencode', hintKey: 'apiKeys.agentSetupHintOpencode', iconClass: 'text-ink', promptId: 'opencode' },
  { id: 'other_local', agent: 'other', labelKey: 'apiKeys.agentSetupOtherLocal', hintKey: 'apiKeys.agentSetupHintOtherLocal', iconClass: 'text-ink-soft', promptId: 'other_local' },
];

export default function McpDocsSection({ onPromptCopied }: { onPromptCopied?: () => void }): ReactNode {
  const { t, locale } = useI18n();
  const { copied, copy } = useCopyText(onPromptCopied);
  const [agentSetup, setAgentSetup] = useState<string>('');
  const prompt = buildInstallPrompt(locale);
  const helpHref = whatsappUrl(t('apiKeys.docsHelpMessage'));
  const selectedAgent = MCP_AGENT_OPTIONS.find((option) => option.id === agentSetup);

  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-card shadow-[0_1px_2px_rgba(16,23,40,0.02)]">
      <div className="p-4 lg:p-6">
        <div className="mb-4 flex flex-col gap-2">
          <span className="text-sm font-bold text-ink">{t('apiKeys.agentSetupLabel')}</span>
          <div role="radiogroup" aria-label={t('apiKeys.agentSetupLabel')} className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {MCP_AGENT_OPTIONS.map((option) => {
              const selected = option.id === agentSetup;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`mcp-agent-setup-${option.id}`}
                  onClick={() => setAgentSetup(option.id)}
                  className={cn(
                    'flex flex-col items-center gap-2 rounded-xl border p-3 transition-all',
                    selected
                      ? 'border-brand ring-2 ring-brand'
                      : 'border-line hover:border-ink-soft hover:shadow-sm',
                  )}
                >
                  <span className={cn('flex size-12 items-center justify-center rounded-xl border border-line bg-[#f7f5f2]', option.iconClass)}>
                    <AgentIcon id={option.agent} className="size-full" />
                  </span>
                  <span className="text-center text-xs font-semibold text-ink">{t(option.labelKey)}</span>
                </button>
              );
            })}
          </div>
          {selectedAgent === undefined ? null : (
            <div
              role="note"
              data-testid={`mcp-agent-setup-hint-${selectedAgent.id}`}
              className="flex flex-col gap-3 rounded-xl border border-line bg-surface px-3.5 py-3"
            >
              <div className="flex items-start gap-3">
                <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-lg border border-line bg-card', selectedAgent.iconClass)}>
                  <AgentIcon id={selectedAgent.agent} className="size-full" />
                </span>
                <span className="text-sm text-ink-soft">{t(selectedAgent.hintKey)}</span>
              </div>
              {selectedAgent.promptId === undefined ? null : (
                <div className="overflow-hidden rounded-xl bg-code">
                  <div className="flex items-center justify-between gap-3 border-b border-white/10 px-3.5 py-2.5">
                    <span className="text-xs font-semibold text-code-text">{t('apiKeys.agentSetupPromptTitle')}</span>
                    <Button
                      type="button"
                      data-testid={`mcp-agent-setup-copy-${selectedAgent.id}`}
                      onClick={() => copy(buildAgentSetupPrompt(locale, selectedAgent.promptId as AgentSetupPromptId))}
                      className="h-auto rounded-lg bg-card px-4 py-1.5 text-xs font-bold text-ink shadow-md transition-colors hover:bg-surface"
                    >
                      {copied ? t('apiKeys.docsCopied') : t('apiKeys.copyPrompt')}
                    </Button>
                  </div>
                  <pre
                    data-testid={`mcp-agent-setup-prompt-${selectedAgent.id}`}
                    className="max-h-64 overflow-auto p-3.5 font-mono text-xs leading-5 whitespace-pre-wrap text-code-text select-text"
                  >
                    {buildAgentSetupPrompt(locale, selectedAgent.promptId)}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="overflow-hidden rounded-xl bg-code shadow-[0_8px_24px_rgba(16,23,40,0.25)]">
          <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
            <span className="text-xs font-semibold text-code-text">{t('apiKeys.installPromptTitle')}</span>
            <Button
              type="button"
              data-testid="copy-mcp-prompt-btn"
              onClick={() => copy(prompt)}
              className="h-auto rounded-lg bg-card px-5 py-2.5 text-sm font-bold text-ink shadow-md transition-colors hover:bg-surface"
            >
              {copied ? t('apiKeys.docsCopied') : t('apiKeys.copyPrompt')}
            </Button>
          </div>
          <pre
            data-testid="mcp-install-prompt"
            className="max-h-80 overflow-auto p-4 font-mono text-xs leading-5 whitespace-pre-wrap text-code-text select-text"
          >
            {prompt}
          </pre>
        </div>

        <details data-testid="mcp-tools" className="group mt-6">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none [&::-webkit-details-marker]:hidden">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-hairline bg-card text-ink [&>svg]:size-5">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="size-5" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="m21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" />
                </svg>
              </span>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-ink">{t('apiKeys.toolsTitle')}</h3>
                <p className="text-sm text-muted-text">{t('apiKeys.toolsSubtitle')}</p>
              </div>
            </div>
            <span aria-hidden="true" className="shrink-0 text-muted-text transition-transform group-open:rotate-180">
              ▾
            </span>
          </summary>

          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" data-testid="mcp-tools-grid">
            {MCP_TOOL_CARDS.map((tool) => (
              <div
                key={tool.id}
                className="flex items-start gap-2.5 rounded-xl border border-line bg-surface/60 px-3 py-2.5"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-card text-muted-text shadow-[0_1px_2px_rgba(16,23,40,0.08)] [&>svg]:size-4">
                  <tool.Icon />
                </span>
                <div className="min-w-0">
                  <p className="truncate font-mono text-xs font-bold text-ink">{tool.id}</p>
                  <p className="mt-0.5 text-xs text-muted-text">{t(tool.descKey)}</p>
                  {tool.actions.length > 0 ? (
                    <p className="mt-1 font-mono text-[11px] leading-4 text-muted-text/80">{tool.actions.join(' · ')}</p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </details>

        <p data-testid="mcp-prompt-key-note" className="mt-5 rounded-xl border border-warning/30 bg-warning-soft p-3 text-xs leading-5 text-warning">
          {t('apiKeys.promptKeyNote')}
        </p>

        <p className="mt-3 rounded-xl border border-warning/30 bg-warning-soft p-3 text-xs leading-5 text-warning">
          {t('apiKeys.docsSecurityNote')}
        </p>

        <a
          href={helpHref}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="mcp-docs-help-cta"
          className="mt-4 inline-flex items-center gap-2 rounded-xl border border-line bg-card px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:bg-surface"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-4" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 5.25h.008v.008H12v-.008Z" />
          </svg>
          {t('apiKeys.needHelp')}
        </a>
      </div>
    </section>
  );
}
