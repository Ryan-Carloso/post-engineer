'use client';

import { useState, type ComponentType, type ReactNode } from 'react';
import type { TranslationKey } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { buildAgentSetupPrompt, buildInstallPrompt, REMOTE_MCP_URL, type AgentSetupPromptId } from '@/lib/mcp-install-prompt';
import { useCopyText } from '@/lib/use-copy-text';
import { whatsappUrl } from '@/lib/public-links';
import { Button } from '@/components/ui/button';
import { AgentIcon, type AgentId } from '@/components/ui/agent-logos';
import { Card } from '@/components/ui/card';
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
  ProfileIcon,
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
  { id: 'personas', actions: ['list', 'get', 'get_pipeline'], descKey: 'apiKeys.toolDescPersonas', Icon: ProfileIcon },
  { id: 'personas_write', actions: ['create', 'update', 'delete', 'set_pipeline'], descKey: 'apiKeys.toolDescPersonasWrite', Icon: ProfileIcon },
  { id: 'persona_media', actions: ['get_card', 'render_prompt'], descKey: 'apiKeys.toolDescPersonaMedia', Icon: ImageIcon },
  { id: 'persona_personality', actions: ['get', 'history'], descKey: 'apiKeys.toolDescPersonaPersonality', Icon: ProfileIcon },
  { id: 'persona_personality_write', actions: ['set', 'propose'], descKey: 'apiKeys.toolDescPersonaPersonalityWrite', Icon: ProfileIcon },
  { id: 'persona_memory', actions: ['context', 'list'], descKey: 'apiKeys.toolDescPersonaMemory', Icon: ProfileIcon },
  { id: 'persona_memory_write', actions: ['add', 'update', 'delete'], descKey: 'apiKeys.toolDescPersonaMemoryWrite', Icon: ProfileIcon },
  { id: 'accounts', actions: ['list', 'get_persona_publishing', 'list_boards'], descKey: 'apiKeys.toolDescAccounts', Icon: AccountsIcon },
  { id: 'accounts_write', actions: ['connect', 'disconnect', 'set_persona_publishing'], descKey: 'apiKeys.toolDescAccountsWrite', Icon: AccountsIcon },
  { id: 'tool_config', actions: ['get'], descKey: 'apiKeys.toolDescToolConfig', Icon: KeyIcon },
  { id: 'tool_config_write', actions: ['save'], descKey: 'apiKeys.toolDescToolConfigWrite', Icon: KeyIcon },
  { id: 'schedules', actions: ['list', 'get_slot'], descKey: 'apiKeys.toolDescSchedules', Icon: CalendarIcon },
  { id: 'schedules_write', actions: ['cancel', 'update_slot_title', 'delete_slot', 'retry_slot', 'retry_dispatch', 'replace_media', 'resync_native', 'set_thumbnail_tags'], descKey: 'apiKeys.toolDescSchedulesWrite', Icon: CalendarIcon },
  { id: 'posts', actions: ['list', 'get'], descKey: 'apiKeys.toolDescPosts', Icon: ExternalLinkIcon },
  { id: 'insights', actions: ['post_metrics', 'last_day', 'retention_curve', 'publish_failures'], descKey: 'apiKeys.toolDescInsights', Icon: HistoryIcon },
  { id: 'scripts', actions: ['list', 'get'], descKey: 'apiKeys.toolDescScripts', Icon: ComposeIcon },
  { id: 'scripts_write', actions: ['create', 'next', 'release'], descKey: 'apiKeys.toolDescScriptsWrite', Icon: ComposeIcon },
  { id: 'experiments', actions: ['results', 'tests'], descKey: 'apiKeys.toolDescExperiments', Icon: ComposeIcon },
  { id: 'experiments_write', actions: ['queue', 'next_variant', 'stop'], descKey: 'apiKeys.toolDescExperimentsWrite', Icon: ComposeIcon },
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
  setup: { kind: 'local'; promptId: AgentSetupPromptId; hintKey: TranslationKey } | { kind: 'remote'; addStepKey: TranslationKey };
}

const MCP_AGENT_OPTIONS: readonly McpAgentOption[] = [
  { id: 'gpt_remote_mcp', agent: 'openai', labelKey: 'apiKeys.agentSetupGptRemoteMcp', setup: { kind: 'remote', addStepKey: 'apiKeys.agentSetupGptStepAdd' } },
  { id: 'grok_remote_mcp', agent: 'grok', labelKey: 'apiKeys.agentSetupGrokRemoteMcp', setup: { kind: 'remote', addStepKey: 'apiKeys.agentSetupGrokStepAdd' } },
  { id: 'claude_code', agent: 'claude', labelKey: 'apiKeys.agentSetupClaudeCode', setup: { kind: 'local', promptId: 'claude_code', hintKey: 'apiKeys.agentSetupHintClaudeCode' } },
  { id: 'muse_code', agent: 'muse', labelKey: 'apiKeys.agentSetupMuseCode', setup: { kind: 'local', promptId: 'muse_code', hintKey: 'apiKeys.agentSetupHintMuseCode' } },
  { id: 'opencode', agent: 'opencode', labelKey: 'apiKeys.agentSetupOpencode', setup: { kind: 'local', promptId: 'opencode', hintKey: 'apiKeys.agentSetupHintOpencode' } },
  { id: 'other_local', agent: 'other', labelKey: 'apiKeys.agentSetupOtherLocal', setup: { kind: 'local', promptId: 'other_local', hintKey: 'apiKeys.agentSetupHintOtherLocal' } },
];

export default function McpDocsSection({ onPromptCopied }: { onPromptCopied?: () => void }): ReactNode {
  const { t, locale } = useI18n();
  const { copied, copy } = useCopyText(onPromptCopied);
  const [agentSetup, setAgentSetup] = useState<string>('');
  const { copied: urlCopied, copy: copyUrl } = useCopyText(onPromptCopied);
  const helpHref = whatsappUrl(t('apiKeys.docsHelpMessage'));
  const selectedAgent = MCP_AGENT_OPTIONS.find((option) => option.id === agentSetup);
  const setup = selectedAgent?.setup;
  let promptText = '';
  if (setup?.kind === 'local') promptText = buildAgentSetupPrompt(locale, setup.promptId);
  else if (setup === undefined) promptText = buildInstallPrompt(locale);
  const promptTitleKey: TranslationKey = setup === undefined ? 'apiKeys.installPromptTitle' : 'apiKeys.agentSetupPromptTitle';

  return (
    <Card as="section" variant="clipped" padding="none">
      <div className="flex flex-col gap-4 p-4 lg:p-6">
        <div className="flex flex-col gap-2">
          <span className="text-sm font-bold text-ink">{t('apiKeys.agentSetupLabel')}</span>
          <div role="radiogroup" aria-label={t('apiKeys.agentSetupLabel')} className="flex flex-wrap gap-2">
            {MCP_AGENT_OPTIONS.map((option) => {
              const selected = option.id === agentSetup;
              return (
                <Button variant="ghost"
                  key={option.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  data-testid={`mcp-agent-setup-${option.id}`}
                  onClick={() => setAgentSetup(option.id)}
                  className={cn(
                    'flex items-center gap-2 rounded-full border py-1.5 pr-3.5 pl-1.5 text-sm font-semibold text-ink transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand',
                    selected ? 'border-brand bg-surface ring-1 ring-brand' : 'border-line hover:bg-surface',
                  )}
                >
                  <AgentIcon id={option.agent} className="size-7 rounded-full border" />
                  {t(option.labelKey)}
                </Button>
              );
            })}
          </div>
        </div>
        {setup?.kind === 'remote' ? (
          <div data-testid={`mcp-agent-setup-hint-${agentSetup}`} className="flex flex-col gap-4 rounded-xl border border-line bg-surface p-4">
            <div className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 rounded-lg border border-line bg-card px-3 py-2 font-mono text-sm break-all text-ink select-all">
                {REMOTE_MCP_URL}
              </code>
              <Button
                type="button"
                data-testid="copy-mcp-url-btn"
                onClick={() => copyUrl(REMOTE_MCP_URL)}
                className="h-auto rounded-lg px-4 py-2 text-sm font-bold"
              >
                {urlCopied ? t('apiKeys.docsCopied') : t('apiKeys.agentSetupCopyUrl')}
              </Button>
            </div>
            <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm text-ink">
              <li>{t(setup.addStepKey)}</li>
              <li>{t('apiKeys.agentSetupStepSignIn')}</li>
              <li>{t('apiKeys.agentSetupStepAsk')}</li>
            </ol>
            <p className="text-xs leading-5 text-muted-text">{t('apiKeys.agentSetupRemoteNote')}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {setup === undefined ? null : (
              <p data-testid={`mcp-agent-setup-hint-${agentSetup}`} className="text-sm text-ink-soft">
                {t(setup.hintKey)}
              </p>
            )}
            <div className="overflow-hidden rounded-xl bg-code shadow-[0_8px_24px_rgba(16,23,40,0.25)]">
              <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
                <span className="text-xs font-semibold text-code-text">{t(promptTitleKey)}</span>
                <Button
                  type="button"
                  data-testid="copy-mcp-prompt-btn"
                  onClick={() => copy(promptText)}
                  className="h-auto rounded-lg bg-card px-5 py-2.5 text-sm font-bold text-ink shadow-md transition-colors hover:bg-surface"
                >
                  {copied ? t('apiKeys.docsCopied') : t('apiKeys.copyPrompt')}
                </Button>
              </div>
              <pre
                data-testid="mcp-install-prompt"
                className="max-h-80 overflow-auto p-4 font-mono text-xs leading-5 whitespace-pre-wrap text-code-text select-text"
              >
                {promptText}
              </pre>
            </div>
            <p data-testid="mcp-prompt-key-note" className="flex items-start gap-2 text-xs leading-5 text-muted-text [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0">
              <KeyIcon />
              {t('apiKeys.promptKeyNote')}
            </p>
          </div>
        )}

        <details data-testid="mcp-tools" className="group border-t border-line pt-4">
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
                  <code className="block truncate font-mono text-xs font-bold text-ink">{tool.id}</code>
                  <p className="mt-0.5 text-xs text-muted-text">{t(tool.descKey)}</p>
                  {tool.actions.length > 0 ? (
                    <code className="mt-1 block font-mono text-xs leading-4 text-muted-text/80">{tool.actions.join(', ')}</code>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </details>

        <a
          href={helpHref}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="mcp-docs-help-cta"
          className="inline-flex items-center gap-2 self-start text-sm font-semibold text-muted-text transition-colors hover:text-ink"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="size-4" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 5.25h.008v.008H12v-.008Z" />
          </svg>
          {t('apiKeys.needHelp')}
        </a>
      </div>
    </Card>
  );
}
