import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/lib/i18n/provider', async () => {
  const { dictionaries } = await import('@/lib/i18n');
  return {
    useI18n: () => ({
      locale: 'en' as const,
      setLocale: vi.fn(),
      t: (key: string, vars?: Record<string, string | number>) => {
        const [section, name] = key.split('.');
        const table = dictionaries.en[section as keyof typeof dictionaries.en] as Record<string, string>;
        const text = table[name] ?? key;
        return vars === undefined ? text : text.replace(/\{(\w+)\}/g, (_m, variable: string) => String(vars[variable]));
      },
    }),
  };
});
vi.mock('@/lib/session-expiry', () => ({ notifyIfSessionExpired: vi.fn() }));

import MyPromptsSection from '../components/my-prompts-section';

interface StoredPrompt {
  slug: string;
  title: string;
  prompt: string;
  kind: string;
  source: 'own' | 'community';
  visibility: 'private' | 'public';
  verified: boolean;
  versionId: string;
  version: number;
}

let stored: StoredPrompt[];
let requests: Array<{ method: string; path: string; body: unknown }>;
let nextFailure: { status: number; body: unknown } | null;
let failDetail: boolean;

function own(slug: string, visibility: StoredPrompt['visibility'], extra: Partial<StoredPrompt> = {}): StoredPrompt {
  return { slug, title: `Title ${slug}`, prompt: `Text of ${slug}`, kind: 'general', source: 'own', visibility, verified: false, versionId: '44444444-4444-4444-8444-444444444444', version: 1, ...extra };
}

function summary(entry: StoredPrompt): Record<string, unknown> {
  const { prompt: _text, versionId: _versionId, version: _version, ...rest } = entry;
  return rest;
}

function detail(entry: StoredPrompt): Record<string, unknown> {
  return { ...entry, body: entry.prompt };
}

function listResponse(url: string): Response | null {
  if (url.startsWith('/api/prompts?')) {
    const kind = new URL(url, 'https://test').searchParams.get('kind');
    const prompts = kind === null ? stored : stored.filter((entry) => entry.kind === kind);
    return Response.json({ success: true, prompts: prompts.map(summary) });
  }
  if (url === '/api/prompts') return Response.json({ success: true, prompts: stored.map(summary) });
  return null;
}

function createResponse(body: unknown): Response {
  const draft = body as { title: string; prompt: string; kind: string; visibility: StoredPrompt['visibility'] };
  const base = draft.title.normalize('NFKD').replace(/[\u0300-\u036f]/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'prompt';
  let slug = base;
  let attempt = 2;
  const taken = (candidate: string): boolean =>
    stored.some((entry) => (entry.slug === candidate && entry.source === 'own') || (draft.visibility === 'public' && entry.slug === candidate && entry.visibility === 'public'));
  while (taken(slug)) {
    slug = `${base}-${attempt}`;
    attempt += 1;
  }
  const created = own(slug, draft.visibility, { title: draft.title, prompt: draft.prompt, kind: draft.kind });
  stored.push(created);
  return Response.json({ success: true, prompt: detail(created) }, { status: 201 });
}

async function handle(url: string, init: RequestInit | undefined): Promise<Response> {
  const method = init?.method ?? 'GET';
  const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
  requests.push({ method, path: url, body });
  if (nextFailure !== null && method !== 'GET') {
    const failure = nextFailure;
    nextFailure = null;
    return Response.json(failure.body, { status: failure.status });
  }
  if (failDetail && method === 'GET' && url !== '/api/prompts') return Response.json({ success: false }, { status: 500 });
  if (method === 'GET') {
    const listed = listResponse(url);
    if (listed !== null) return listed;
  }
  if (url === '/api/prompts' && method === 'POST') return createResponse(body);
  const match = /^\/api\/prompts\/([^/]+)$/.exec(url);
  const entry = match === null ? undefined : stored.find((candidate) => candidate.slug === decodeURIComponent(match[1]));
  if (match === null || entry === undefined) return Response.json({ success: false, code: 'PROMPT_NOT_FOUND' }, { status: 404 });
  if (method === 'PATCH') {
    Object.assign(entry, body);
    return Response.json({ success: true, prompt: detail(entry) });
  }
  if (method === 'DELETE') {
    stored = stored.filter((candidate) => candidate !== entry);
    return Response.json({ success: true });
  }
  return Response.json({ success: true, prompt: detail(entry) });
}

function renderSection(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MyPromptsSection />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  stored = [];
  requests = [];
  nextFailure = null;
  failDetail = false;
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => handle(String(input), init)));
  Object.defineProperty(window.navigator, 'clipboard', {
    value: { writeText: vi.fn().mockResolvedValue(undefined) },
    writable: true,
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fill(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(new RegExp(label, 'i')), { target: { value } });
}

async function fillKind(kind: string): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByTestId('user-prompt-kind'));
  await user.click(await screen.findByRole('option', { name: kind.charAt(0).toUpperCase() + kind.slice(1) }));
}

describe('MyPromptsSection', () => {

  it('lists the own prompts with their visibility badge', async () => {
    stored = [own('mine', 'private'), own('shared', 'public')];
    renderSection();
    expect(await screen.findByTestId('user-prompt-visibility-mine')).toHaveTextContent('Private');
    expect(screen.getByTestId('user-prompt-visibility-shared')).toHaveTextContent('Public');
  });

  it('creates a prompt, closes the form and shows it as private', async () => {
    renderSection();
    await screen.findByText('You have no prompts yet.');
    fireEvent.click(screen.getByTestId('new-user-prompt-btn'));
    fill('Title', 'My prompt');
    fill('Prompt text', 'Write three beats.');
    await fillKind('script');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByTestId('user-prompt-my-prompt')).toBeInTheDocument();
    expect(screen.queryByTestId('user-prompt-form')).not.toBeInTheDocument();
    expect(screen.getByTestId('user-prompt-visibility-my-prompt')).toHaveTextContent('Private');
    expect(screen.getByTestId('user-prompt-kind-my-prompt')).toHaveTextContent('Kind: Script');
    expect(requests.find((request) => request.method === 'POST')?.body).toEqual({
      title: 'My prompt',
      prompt: 'Write three beats.',
      kind: 'script',
      visibility: 'private',
    });
  });

  it('creates a public prompt in one step and warns that anyone can read it', async () => {
    renderSection();
    await screen.findByText('You have no prompts yet.');
    fireEvent.click(screen.getByTestId('new-user-prompt-btn'));
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    fill('Title', 'Open one');
    fill('Prompt text', 'Anyone may read this.');
    await fillKind('general');
    fireEvent.click(screen.getByLabelText(/Public: anyone can read and copy it/));
    expect(screen.getByRole('note')).toHaveTextContent('Do not put secrets in it');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByTestId('user-prompt-visibility-open-one')).toHaveTextContent('Public');
    expect(requests.find((request) => request.method === 'POST')?.body).toMatchObject({ visibility: 'public' });
  });

  it('keeps Save disabled until the title, text and kind are filled', async () => {
    renderSection();
    await screen.findByText('You have no prompts yet.');
    fireEvent.click(screen.getByTestId('new-user-prompt-btn'));
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    expect(screen.getByTestId('user-prompt-kind')).toHaveTextContent('Choose kind');
    fill('Title', 'T');
    expect(save).toBeDisabled();
    fill('Prompt text', 'P');
    expect(save).toBeDisabled();
    await fillKind('image');
    expect(save).toBeEnabled();
  });

  it('shows the explanation of the one clicked agent card and never saves the choice', async () => {
    renderSection();
    await screen.findByText('You have no prompts yet.');
    fireEvent.click(screen.getByTestId('new-user-prompt-btn'));
    fill('Title', 'Multi agent');
    fill('Prompt text', 'Write three beats.');
    await fillKind('script');
    expect(screen.queryByTestId('user-prompt-target-hint-gpt_remote_mcp')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'GPT via remote MCP' }));
    expect(screen.getByTestId('user-prompt-target-hint-gpt_remote_mcp')).toHaveTextContent('post-engineer.com/mcp');
    fireEvent.click(screen.getByRole('radio', { name: 'OpenCode' }));
    expect(screen.queryByTestId('user-prompt-target-hint-gpt_remote_mcp')).not.toBeInTheDocument();
    expect(screen.getByTestId('user-prompt-target-hint-opencode')).toHaveTextContent('opencode.json');
    expect(screen.getByText(/never saved\. Choose one agent/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByTestId('user-prompt-multi-agent')).toBeInTheDocument();
    expect(requests.find((request) => request.method === 'POST')?.body).toEqual({
      title: 'Multi agent',
      prompt: 'Write three beats.',
      kind: 'script',
      visibility: 'private',
    });
  });

  it('selects exactly one agent card at a time and shows only its explanation', async () => {
    renderSection();
    await screen.findByText('You have no prompts yet.');
    fireEvent.click(screen.getByTestId('new-user-prompt-btn'));
    const cases = [
      { label: 'GPT via remote MCP', option: 'gpt_remote_mcp', hint: 'post-engineer.com/mcp', tile: '#10a37f' },
      { label: 'Claude Code', option: 'claude_code', hint: '.mcp.json', tile: '#d97757' },
      { label: 'Muse Code', option: 'muse_code', hint: 'connected in the workspace', tile: '#171717' },
      { label: 'OpenCode', option: 'opencode', hint: 'opencode.json', tile: '#2563eb' },
      { label: 'Any AI chat (paste manually)', option: 'any_chat', hint: 'no MCP at all', tile: '#7c3aed' },
    ];
    for (const entry of cases) {
      expect(screen.queryByTestId(`user-prompt-target-hint-${entry.option}`)).not.toBeInTheDocument();
      const card = screen.getByTestId(`user-prompt-target-${entry.option}`);
      expect(card).toBe(screen.getByRole('radio', { name: entry.label }));
      expect(card.className).toContain('overflow-hidden');
      expect(card.className).toContain('border-line');
      expect(card.className).not.toContain('ring-brand');
      expect(card.querySelector('svg')).not.toBeNull();
      expect(card.firstElementChild?.className).toContain('text-white');
      expect(card.firstElementChild?.className).toContain(entry.tile);
    }
    let previous: (typeof cases)[number] | null = null;
    for (const entry of cases) {
      const card = screen.getByRole('radio', { name: entry.label });
      expect(card).toHaveAttribute('aria-checked', 'false');
      fireEvent.click(card);
      expect(card).toHaveAttribute('aria-checked', 'true');
      expect(card.className).toContain('ring-brand');
      expect(screen.getByTestId(`user-prompt-target-hint-${entry.option}`)).toHaveTextContent(entry.hint);
      expect(screen.getByTestId(`user-prompt-target-hint-${entry.option}`).querySelector('svg')).not.toBeNull();
      expect(screen.getByTestId(`user-prompt-target-hint-${entry.option}`).firstElementChild?.className).toContain('text-white');
      expect(screen.getByTestId(`user-prompt-target-hint-${entry.option}`).firstElementChild?.className).toContain(entry.tile);
      if (previous !== null) {
        expect(screen.queryByTestId(`user-prompt-target-hint-${previous.option}`)).not.toBeInTheDocument();
        expect(screen.getByRole('radio', { name: previous.label })).toHaveAttribute('aria-checked', 'false');
        expect(screen.getByRole('radio', { name: previous.label }).className).not.toContain('ring-brand');
      }
      fireEvent.click(card);
      expect(card).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByTestId(`user-prompt-target-hint-${entry.option}`)).toBeInTheDocument();
      previous = entry;
    }
  });

  it('filters the list by kind through the API query parameter', async () => {
    stored = [own('scripty', 'private', { kind: 'script' }), own('vid', 'private', { kind: 'video' })];
    renderSection();
    expect(await screen.findByTestId('user-prompt-scripty')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByTestId('user-prompts-kind-filter'));
    await user.click(await screen.findByRole('option', { name: 'Video' }));
    expect(await screen.findByTestId('user-prompt-vid')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('user-prompt-scripty')).not.toBeInTheDocument());
    expect(requests.some((request) => request.path === '/api/prompts?kind=video')).toBe(true);
  });

  it('shows a localized message, never the raw server error, and keeps the form open when the slug is taken', async () => {
    renderSection();
    await screen.findByText('You have no prompts yet.');
    fireEvent.click(screen.getByTestId('new-user-prompt-btn'));
    fill('Title', 'T');
    fill('Prompt text', 'P');
    await fillKind('general');
    nextFailure = { status: 409, body: { success: false, error: 'duplicate key value violates', code: 'PROMPT_SLUG_TAKEN' } };
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Another public prompt already uses this prompt address.');
    expect(screen.queryByText(/duplicate key/)).not.toBeInTheDocument();
    expect(screen.getByTestId('user-prompt-form')).toBeInTheDocument();
  });

  it('edits a prompt: loads its stored text and sends only title and text', async () => {
    stored = [own('mine', 'private')];
    renderSection();
    const row = await screen.findByTestId('user-prompt-mine');
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));
    expect(await screen.findByTestId('user-prompt-form')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Slug/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Prompt text/)).toHaveValue('Text of mine');
    fill('Title', 'Renamed');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByTestId('user-prompt-form')).not.toBeInTheDocument());
    expect(requests.find((request) => request.method === 'PATCH')).toMatchObject({
      path: '/api/prompts/mine',
      body: { title: 'Renamed', prompt: 'Text of mine', visibility: 'private' },
    });
    expect(await screen.findByText('Renamed')).toBeInTheDocument();
  });

  it('makes a private prompt public and back to private with the row button, no review in between', async () => {
    stored = [own('mine', 'private')];
    renderSection();
    const row = await screen.findByTestId('user-prompt-mine');
    expect(within(row).queryByRole('button', { name: 'Make private' })).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'Make public' }));
    await waitFor(() => expect(screen.getByTestId('user-prompt-visibility-mine')).toHaveTextContent('Public'));
    expect(requests.find((request) => request.method === 'PATCH')?.body).toEqual({ visibility: 'public' });
    fireEvent.click(within(screen.getByTestId('user-prompt-mine')).getByRole('button', { name: 'Make private' }));
    await waitFor(() => expect(screen.getByTestId('user-prompt-visibility-mine')).toHaveTextContent('Private'));
  });

  it('shows a localized message when making a prompt public fails because the slug is taken', async () => {
    stored = [own('mine', 'private')];
    renderSection();
    const row = await screen.findByTestId('user-prompt-mine');
    nextFailure = { status: 409, body: { success: false, error: 'duplicate key value', code: 'PROMPT_SLUG_TAKEN' } };
    fireEvent.click(within(row).getByRole('button', { name: 'Make public' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Another public prompt already uses this prompt address.');
    expect(screen.getByTestId('user-prompt-visibility-mine')).toHaveTextContent('Private');
  });

  it('deletes only after the user confirms', async () => {
    stored = [own('mine', 'private')];
    const confirm = vi.spyOn(window, 'confirm');
    renderSection();
    const row = await screen.findByTestId('user-prompt-mine');
    confirm.mockReturnValueOnce(false);
    fireEvent.click(within(row).getByRole('button', { name: 'Delete' }));
    expect(requests.some((request) => request.method === 'DELETE')).toBe(false);
    confirm.mockReturnValueOnce(true);
    fireEvent.click(within(row).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByTestId('user-prompt-mine')).not.toBeInTheDocument());
    expect(requests.filter((request) => request.method === 'DELETE')).toHaveLength(1);
  });

  it('copies the full prompt text, fetched on demand, since the list carries no text', async () => {
    stored = [own('mine', 'private')];
    renderSection();
    const row = await screen.findByTestId('user-prompt-mine');
    expect(JSON.stringify(requests)).not.toContain('Text of mine');
    fireEvent.click(within(row).getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(window.navigator.clipboard.writeText).toHaveBeenCalledWith('Text of mine'));
    expect(await within(row).findByRole('button', { name: 'Copied!' })).toBeInTheDocument();
  });

  it('filters the own prompts by what the user types and says when nothing matches', async () => {
    stored = [own('alpha', 'private'), own('beta', 'public')];
    renderSection();
    const box = await screen.findByTestId('user-prompts-search');
    fireEvent.change(box, { target: { value: 'ALPHA' } });
    expect(screen.getByTestId('user-prompt-alpha')).toBeInTheDocument();
    expect(screen.queryByTestId('user-prompt-beta')).not.toBeInTheDocument();
    expect(screen.queryByText('No prompt matches your search.')).not.toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'zzz-nothing' } });
    expect(screen.getByText('No prompt matches your search.')).toBeInTheDocument();
    fireEvent.change(box, { target: { value: '' } });
    expect(screen.getByTestId('user-prompt-beta')).toBeInTheDocument();
  });

  it('leaves community prompts to the public prompts section and hides the search box without own prompts', async () => {
    stored = [own('theirs', 'public', { source: 'community' })];
    renderSection();
    expect(await screen.findByText('You have no prompts yet.')).toBeInTheDocument();
    expect(screen.queryByTestId('user-prompt-theirs')).not.toBeInTheDocument();
    expect(screen.queryByTestId('user-prompts-search')).not.toBeInTheDocument();
  });

  it('shows an error with a retry when the list cannot be loaded', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => new Response('<html>502</html>', { status: 502 })));
    renderSection();
    expect(await screen.findByText('Could not load your prompts. Try again.')).toBeInTheDocument();
    stored = [own('mine', 'private')];
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => handle(String(input), init)));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('user-prompt-mine')).toBeInTheDocument();
  });

  it('disables the row actions while a change is in flight', async () => {
    stored = [own('mine', 'private')];
    renderSection();
    const row = await screen.findByTestId('user-prompt-mine');
    let release: (response: Response) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(() => new Promise<Response>((resolve) => { release = resolve; })));
    fireEvent.click(within(row).getByRole('button', { name: 'Make public' }));
    await waitFor(() => expect(within(row).getByRole('button', { name: 'Edit' })).toBeDisabled());
    expect(within(row).getByRole('button', { name: 'Delete' })).toBeDisabled();
    release(Response.json({ success: true, prompt: detail(own('mine', 'public')) }));
  });

  it('shows a localized error and keeps the form closed when the prompt text cannot be loaded for editing', async () => {
    stored = [own('mine', 'private')];
    renderSection();
    const row = await screen.findByTestId('user-prompt-mine');
    failDetail = true;
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Try again.');
    expect(screen.queryByTestId('user-prompt-form')).not.toBeInTheDocument();
  });

  it('shows a localized error and copies nothing when the prompt text cannot be loaded for copying', async () => {
    stored = [own('mine', 'private')];
    renderSection();
    const row = await screen.findByTestId('user-prompt-mine');
    failDetail = true;
    fireEvent.click(within(row).getByRole('button', { name: 'Copy' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(window.navigator.clipboard.writeText).not.toHaveBeenCalled();
  });

  it('keeps the prompt and shows an error when deleting fails', async () => {
    stored = [own('mine', 'private')];
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderSection();
    const row = await screen.findByTestId('user-prompt-mine');
    nextFailure = { status: 500, body: { success: false, error: 'internal detail' } };
    fireEvent.click(within(row).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Try again.');
    expect(screen.queryByText(/internal detail/)).not.toBeInTheDocument();
    expect(screen.getByTestId('user-prompt-mine')).toBeInTheDocument();
  });

  it('keeps the edit form open with the error when saving an edit fails, and closes it on Cancel', async () => {
    stored = [own('mine', 'private')];
    renderSection();
    const row = await screen.findByTestId('user-prompt-mine');
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));
    await screen.findByTestId('user-prompt-form');
    nextFailure = { status: 429, body: { success: false } };
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests');
    expect(screen.getByTestId('user-prompt-form')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('user-prompt-form')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('locks the new prompt button while the form is open', async () => {
    renderSection();
    await screen.findByText('You have no prompts yet.');
    fireEvent.click(screen.getByTestId('new-user-prompt-btn'));
    expect(screen.getByTestId('new-user-prompt-btn')).toBeDisabled();
  });
});
