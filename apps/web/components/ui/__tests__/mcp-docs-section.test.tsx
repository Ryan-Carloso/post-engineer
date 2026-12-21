import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import McpDocsSection from '@/components/ui/mcp-docs-section';
import { buildAgentSetupPrompt, buildInstallPrompt } from '@/lib/mcp-install-prompt';

let mockLocale: 'en' | 'pt' = 'en';

vi.mock('@/lib/i18n/provider', () => {
  const translations: Record<string, string> = {
    'apiKeys.needHelp': 'Need help?',
    'apiKeys.installPromptTitle': 'Install prompt',
    'apiKeys.docsHelpMessage': 'I need help',
    'apiKeys.copyPrompt': 'Copy prompt',
    'apiKeys.promptKeyNote': 'The prompt never carries your key.',
    'apiKeys.docsCopied': 'Copied!',
    'apiKeys.toolsTitle': 'Available tools',
    'apiKeys.toolsSubtitle': 'Tools your agent gets.',
    'apiKeys.agentSetupLabel': 'Where will you use the MCP?',
    'apiKeys.agentSetupGptRemoteMcp': 'GPT (remote MCP)',
    'apiKeys.agentSetupClaudeCode': 'Claude Code',
    'apiKeys.agentSetupMuseCode': 'Muse Code',
    'apiKeys.agentSetupOpencode': 'OpenCode',
    'apiKeys.agentSetupHintClaudeCode': 'claude code setup .mcp.json from_file',
    'apiKeys.agentSetupHintMuseCode': 'muse code setup workspace POST_ENGINEER_API_KEY',
    'apiKeys.agentSetupHintOpencode': 'opencode setup opencode.json 30000',
    'apiKeys.agentSetupGrokRemoteMcp': 'Grok (remote MCP)',
    'apiKeys.agentSetupOtherLocal': 'Other local agent',
    'apiKeys.agentSetupPromptTitle': 'Prompt for this agent',
    'apiKeys.agentSetupCopyUrl': 'Copy URL',
    'apiKeys.agentSetupGptStepAdd': 'gpt add connector',
    'apiKeys.agentSetupGrokStepAdd': 'grok add connector',
    'apiKeys.agentSetupStepSignIn': 'sign in with OAuth',
    'apiKeys.agentSetupStepAsk': 'ask in chat',
    'apiKeys.agentSetupRemoteNote': 'every persona, signed upload',
    'apiKeys.agentSetupHintOtherLocal': 'other local setup mcpServers',
  };
  return {
    useI18n: () => ({
      t: (key: string) => translations[key] ?? key,
      get locale() {
        return mockLocale;
      },
      setLocale: vi.fn(),
    }),
  };
});

describe('McpDocsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLocale = 'en';
    Object.defineProperty(window.navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('renders the install prompt, tools, and help link', () => {
    render(<McpDocsSection />);

    expect(screen.getByText('Install prompt')).toBeInTheDocument();
    expect(screen.getByText('Available tools')).toBeInTheDocument();
    expect(screen.getByText('Tools your agent gets.')).toBeInTheDocument();
    expect(screen.getByTestId('copy-mcp-prompt-btn')).toHaveTextContent('Copy prompt');
    const help = screen.getByRole('link', { name: 'Need help?' });
    expect(help).toHaveAttribute('href', expect.stringContaining('https://wa.me/351962248268'));
    expect(help).toHaveAttribute('href', expect.stringContaining('text=I%20need%20help'));
  });


  it('keeps the tools grid collapsed by default so the prompt stays the focus', () => {
    render(<McpDocsSection />);
    const tools = screen.getByTestId('mcp-tools');
    expect(tools.tagName).toBe('DETAILS');
    expect(tools).not.toHaveAttribute('open');
    expect(tools).toContainElement(screen.getByTestId('mcp-tools-grid'));
    expect(within(tools).getByText('Available tools').closest('summary')).not.toBeNull();
  });

  it('renders the tools grid with the 26 tools and the actions of each', () => {
    render(<McpDocsSection />);

    const grid = screen.getByTestId('mcp-tools-grid');
    expect(grid).toBeInTheDocument();
    const ids = [...grid.querySelectorAll('p.font-bold')].map((p) => p.textContent);
    expect(ids).toEqual([
      'publish_video',
      'personas',
      'personas_write',
      'persona_media',
      'persona_personality',
      'persona_personality_write',
      'persona_memory',
      'persona_memory_write',
      'accounts',
      'accounts_write',
      'tool_config',
      'tool_config_write',
      'schedules',
      'schedules_write',
      'posts',
      'insights',
      'scripts',
      'scripts_write',
      'experiments',
      'experiments_write',
      'prompts',
      'prompts_write',
      'pipeline_posts',
      'pipeline_posts_write',
      'live',
      'live_write',
    ]);
    const ACTIONS: Record<string, string> = {
      publish_video: 'from_file · create_upload · complete_upload · publish_upload · publish_existing',
      personas: 'list · get · get_pipeline',
      personas_write: 'create · update · delete · set_pipeline',
      persona_media: 'get_card · render_prompt',
      persona_personality: 'get · history',
      persona_personality_write: 'set · propose',
      persona_memory: 'context · list',
      persona_memory_write: 'add · update · delete',
      accounts: 'list · get_persona_publishing · list_boards',
      accounts_write: 'connect · disconnect · set_persona_publishing',
      tool_config: 'get',
      tool_config_write: 'save',
      schedules: 'list · get_slot',
      schedules_write: 'cancel · update_slot_title · delete_slot · retry_slot · retry_dispatch · replace_media · resync_native · set_thumbnail_tags',
      posts: 'list · get',
      insights: 'post_metrics · last_day · retention_curve · publish_failures',
      scripts: 'list · get',
      scripts_write: 'create · next · release',
      experiments: 'results · tests',
      experiments_write: 'queue · next_variant · stop',
      prompts: 'list · get · versions · personas',
      prompts_write: 'create · update · delete · restore · link_personas',
      pipeline_posts: 'queue',
      pipeline_posts_write: 'enqueue · claim · submit',
      live: 'get',
      live_write: 'create · end · pairing_code',
    };
    for (const [tool, actions] of Object.entries(ACTIONS)) {
      const card = [...grid.querySelectorAll('p.font-bold')].find((p) => p.textContent === tool)?.parentElement;
      const actionLine = card?.querySelector('p.font-mono:not(.font-bold)')?.textContent ?? '';
      expect(actionLine, `${tool} actions`).toBe(actions);
    }
    for (const descKey of [
      'apiKeys.toolDescPublishVideo',
      'apiKeys.toolDescPersonas',
      'apiKeys.toolDescPersonaMedia',
      'apiKeys.toolDescAccounts',
      'apiKeys.toolDescToolConfig',
      'apiKeys.toolDescSchedules',
      'apiKeys.toolDescPosts',
      'apiKeys.toolDescInsights',
      'apiKeys.toolDescScripts',
      'apiKeys.toolDescExperiments',
      'apiKeys.toolDescPrompts',
      'apiKeys.toolDescPipelinePosts',
      'apiKeys.toolDescPersonasWrite',
      'apiKeys.toolDescPersonaPersonalityWrite',
      'apiKeys.toolDescPersonaMemoryWrite',
      'apiKeys.toolDescAccountsWrite',
      'apiKeys.toolDescToolConfigWrite',
      'apiKeys.toolDescSchedulesWrite',
      'apiKeys.toolDescScriptsWrite',
      'apiKeys.toolDescPromptsWrite',
      'apiKeys.toolDescPipelinePostsWrite',
    ]) {
      expect(within(grid).getByText(descKey)).toBeInTheDocument();
    }
  });

  it('lets the user pick exactly one agent and shows only its setup explanation with its real icon', () => {
    render(<McpDocsSection />);
    expect(screen.getByText('Where will you use the MCP?')).toBeInTheDocument();
    const cases = [
      { label: 'GPT (remote MCP)', option: 'gpt_remote_mcp', agent: 'openai', hint: 'gpt add connector', prompt: null },
      { label: 'Grok (remote MCP)', option: 'grok_remote_mcp', agent: 'grok', hint: 'grok add connector', prompt: null },
      { label: 'Claude Code', option: 'claude_code', agent: 'claude', hint: '.mcp.json', prompt: '.mcp.json' },
      { label: 'Muse Code', option: 'muse_code', agent: 'muse', hint: 'workspace', prompt: 'POST_ENGINEER_API_KEY' },
      { label: 'OpenCode', option: 'opencode', agent: 'opencode', hint: 'opencode.json', prompt: '"timeout": 30000' },
      { label: 'Other local agent', option: 'other_local', agent: 'other', hint: 'other local setup', prompt: 'mcpServers' },
    ] as const;
    for (const entry of cases) {
      expect(screen.queryByTestId(`mcp-agent-setup-hint-${entry.option}`)).not.toBeInTheDocument();
      const card = screen.getByTestId(`mcp-agent-setup-${entry.option}`);
      expect(card).toBe(screen.getByRole('radio', { name: entry.label }));
      expect(card.className).toContain('border-line');
      expect(card.className).not.toContain('ring-brand');
      expect(card.querySelector('svg')).not.toBeNull();
      expect(card.querySelector(`[data-agent-icon="${entry.agent}"]`)).not.toBeNull();
      expect(card.firstElementChild).toHaveAttribute('data-agent-icon', entry.agent);
    }
    let previous: (typeof cases)[number] | null = null;
    for (const entry of cases) {
      const card = screen.getByRole('radio', { name: entry.label });
      expect(card).toHaveAttribute('aria-checked', 'false');
      fireEvent.click(card);
      expect(card).toHaveAttribute('aria-checked', 'true');
      expect(card.className).toContain('ring-brand');
      const hint = screen.getByTestId(`mcp-agent-setup-hint-${entry.option}`);
      expect(hint).toHaveTextContent(entry.hint);
      expect(screen.queryAllByTestId('mcp-install-prompt')).toHaveLength(entry.prompt === null ? 0 : 1);
      if (entry.prompt === null) {
        expect(screen.queryByTestId('copy-mcp-prompt-btn')).not.toBeInTheDocument();
        expect(screen.queryByTestId('mcp-prompt-key-note')).not.toBeInTheDocument();
        expect(hint).toHaveTextContent('https://post-engineer.com/mcp');
        expect(within(hint).getAllByRole('listitem').map((item) => item.textContent)).toEqual([entry.hint, 'sign in with OAuth', 'ask in chat']);
        expect(hint).toHaveTextContent('every persona, signed upload');
      } else {
        const agentPrompt = screen.getByTestId('mcp-install-prompt');
        expect(agentPrompt.textContent).toBe(buildAgentSetupPrompt('en', entry.option));
        expect(agentPrompt).toHaveTextContent(entry.prompt);
        expect(agentPrompt).toHaveTextContent('post-engineer-mcp@latest');
        expect(agentPrompt).not.toHaveTextContent('pe_live_');
        expect(screen.getByTestId('copy-mcp-prompt-btn')).toBeInTheDocument();
        expect(screen.getByText('Prompt for this agent')).toBeInTheDocument();
        expect(screen.queryByText('Install prompt')).not.toBeInTheDocument();
      }
      if (previous !== null) {
        expect(screen.queryByTestId(`mcp-agent-setup-hint-${previous.option}`)).not.toBeInTheDocument();
        expect(screen.getByRole('radio', { name: previous.label })).toHaveAttribute('aria-checked', 'false');
        expect(screen.getByRole('radio', { name: previous.label }).className).not.toContain('ring-brand');
      }
      fireEvent.click(card);
      expect(card).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByTestId(`mcp-agent-setup-hint-${entry.option}`)).toBeInTheDocument();
      previous = entry;
    }
    expect(screen.getByTestId('mcp-install-prompt').textContent).toBe(buildAgentSetupPrompt('en', 'other_local'));
  });

  it('copies the remote URL and counts it as the setup step being done', async () => {
    const onPromptCopied = vi.fn();
    render(<McpDocsSection onPromptCopied={onPromptCopied} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Grok (remote MCP)' }));
    expect(screen.getByTestId('copy-mcp-url-btn')).toHaveTextContent('Copy URL');
    fireEvent.click(screen.getByTestId('copy-mcp-url-btn'));
    expect(window.navigator.clipboard.writeText).toHaveBeenLastCalledWith('https://post-engineer.com/mcp');
    await waitFor(() => expect(screen.getByTestId('copy-mcp-url-btn')).toHaveTextContent('Copied!'));
    expect(onPromptCopied).toHaveBeenCalledTimes(1);
  });

  it('copies only the selected local agent prompt, in its own config format', async () => {
    render(<McpDocsSection />);
    fireEvent.click(screen.getByRole('radio', { name: 'OpenCode' }));
    expect(screen.getAllByTestId('mcp-install-prompt')).toHaveLength(1);
    expect(screen.getByTestId('mcp-install-prompt').textContent).toBe(buildAgentSetupPrompt('en', 'opencode'));
    fireEvent.click(screen.getByTestId('copy-mcp-prompt-btn'));
    expect(window.navigator.clipboard.writeText).toHaveBeenLastCalledWith(buildAgentSetupPrompt('en', 'opencode'));
    await waitFor(() => expect(screen.getByTestId('copy-mcp-prompt-btn')).toHaveTextContent('Copied!'));
    expect(screen.getByTestId('mcp-install-prompt')).toHaveTextContent('"command": ["npx", "-y", "post-engineer-mcp@latest"]');
    expect(screen.getByTestId('mcp-install-prompt')).not.toHaveTextContent('mcpServers');
  });

  it('shows and copies the localized prompt with the placeholder when there is no key', async () => {
    for (const locale of ['en', 'pt'] as const) {
      mockLocale = locale;
      const { unmount } = render(<McpDocsSection />);
      const expected = buildInstallPrompt(locale);
      expect(screen.getByTestId('mcp-install-prompt').textContent).toBe(expected);

      fireEvent.click(screen.getByTestId('copy-mcp-prompt-btn'));
      expect(window.navigator.clipboard.writeText).toHaveBeenLastCalledWith(expected);
      expect(await screen.findByText('Copied!')).toBeInTheDocument();
      unmount();
    }
  });

  it('shows the key note and never embeds a key in the prompt', () => {
    render(<McpDocsSection />);
    expect(screen.getByTestId('mcp-prompt-key-note')).toHaveTextContent('The prompt never carries your key.');
    expect(screen.getByTestId('mcp-install-prompt').textContent).not.toContain('pe_live_');
    expect(screen.getByTestId('mcp-install-prompt').textContent).toContain('<MY_API_KEY>');
  });

  it('reports the copy to the page only after the clipboard write succeeds', async () => {
    const onPromptCopied = vi.fn();
    render(<McpDocsSection onPromptCopied={onPromptCopied} />);
    expect(onPromptCopied).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('copy-mcp-prompt-btn'));
    expect(await screen.findByText('Copied!')).toBeInTheDocument();
    expect(onPromptCopied).toHaveBeenCalledTimes(1);
  });

  it('does not report a copy when the clipboard write is rejected', async () => {
    const onPromptCopied = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(window.navigator.clipboard.writeText).mockRejectedValueOnce(new Error('denied'));
    render(<McpDocsSection onPromptCopied={onPromptCopied} />);
    fireEvent.click(screen.getByTestId('copy-mcp-prompt-btn'));
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(onPromptCopied).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it('resets the copy button label after the confirmation timeout', async () => {
    vi.useFakeTimers();
    try {
      render(<McpDocsSection />);

      await act(async () => {
        fireEvent.click(screen.getByTestId('copy-mcp-prompt-btn'));
      });
      expect(screen.getByTestId('copy-mcp-prompt-btn')).toHaveTextContent('Copied!');

      act(() => {
        vi.advanceTimersByTime(2500);
      });
      expect(screen.getByTestId('copy-mcp-prompt-btn')).toHaveTextContent('Copy prompt');
    } finally {
      vi.useRealTimers();
    }
  });
});
