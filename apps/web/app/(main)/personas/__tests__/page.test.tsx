import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('next/image', () => ({
  default: ({ alt, unoptimized: _unoptimized, ...props }: React.ComponentProps<'img'> & { unoptimized?: boolean }) => <img alt={alt} {...props} />,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/personas',
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));
vi.mock('@/lib/supabase/client', () => ({ createSupabaseClient: () => ({ auth: { getSession: vi.fn() } }) }));
vi.mock('@/lib/client-analytics', () => ({ trackClientEvent: vi.fn() }));
vi.mock('@/components/github-star-prompt', () => ({ queueGithubStarPrompt: vi.fn() }));
vi.mock('@/lib/oauth/google-handler', () => ({ useYouTubeOAuth: vi.fn() }));

import ChannelsPage from '../page';
import { queueGithubStarPrompt } from '@/components/github-star-prompt';
import { trackClientEvent } from '@/lib/client-analytics';
import { I18nProvider } from '@/lib/i18n/provider';
import { useYouTubeOAuth } from '@/lib/oauth/google-handler';
import { emptyPersonaDefaultAccounts, type PersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';

interface Persona { id: string; name: string; createdAt: string; aiLabel: boolean; boundAccounts?: PersonaDefaultAccounts }

const youtube = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ provider: 'youtube', recordId: `r-${id}`, channelId: id, channelName: name, email: '', connectedAt: 0, lastUsed: 0, ...extra });
const bluesky = (id: string, handle: string) => ({ provider: 'bluesky', recordId: `r-${id}`, did: id, handle, connectedAt: 0, lastUsed: 0 });
const kick = { provider: 'kick', recordId: 'r-kick', providerAccountId: 'k1', accountName: 'Canal Kick', connectedAt: 0, lastUsed: 0 };

function persona(id: string, name: string, bound?: Partial<PersonaDefaultAccounts>): Persona {
  return { id, name, createdAt: '2026-08-29T00:00:00Z', aiLabel: false, ...(bound === undefined ? {} : { boundAccounts: { ...emptyPersonaDefaultAccounts(), ...bound } }) };
}

const server: { personas: Persona[]; accounts: unknown[]; accountsStatus: number; saveStatus: number; onBlueskyConnect: () => void } = {
  personas: [], accounts: [], accountsStatus: 200, saveStatus: 200, onBlueskyConnect: () => undefined,
};
const saved: { personaId: string | null; accounts: PersonaDefaultAccounts }[] = [];
const created: FormData[] = [];
const deleted: string[] = [];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

async function respond(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input), 'http://localhost');
  const method = init?.method ?? 'GET';
  if (url.pathname === '/api/persona/list') return json({ authenticated: true, personas: server.personas });
  if (url.pathname === '/api/account' && method === 'DELETE') {
    deleted.push(url.searchParams.get('providerAccountId') ?? '');
    return json({ success: true });
  }
  if (url.pathname === '/api/account') return json({ authenticated: true, accounts: server.accounts }, server.accountsStatus);
  if (url.pathname === '/api/persona/publishing-accounts') {
    const { accounts } = JSON.parse(String(init?.body)) as { accounts: PersonaDefaultAccounts };
    const personaId = url.searchParams.get('personaId');
    saved.push({ personaId, accounts });
    if (server.saveStatus !== 200) return json({ success: false, error: 'raw server text' }, server.saveStatus);
    server.personas = server.personas.map((item) => (item.id === personaId ? { ...item, boundAccounts: accounts } : item));
    return json({ success: true, defaults: accounts });
  }
  if (url.pathname === '/api/bluesky-connect') {
    server.onBlueskyConnect();
    return json({ success: true });
  }
  if (url.pathname === '/api/persona' && init?.body instanceof FormData) {
    created.push(init.body);
    server.personas = [...server.personas, persona('p-new', String(init.body.get('name')), JSON.parse(String(init.body.get('publishingAccounts'))))];
    return json({ success: true, personaId: 'p-new' });
  }
  throw new Error(`Unexpected request ${method} ${url.pathname}`);
}

function tree(client: QueryClient) {
  return <QueryClientProvider client={client}><I18nProvider><ChannelsPage /></I18nProvider></QueryClientProvider>;
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { client, ...render(tree(client)) };
}

const card = (name: string) => screen.findByRole('region', { name });

async function connectBluesky(name: string): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: `Adicionar Bluesky a ${name}` }));
  fireEvent.change(await screen.findByTestId('bluesky-handle-input'), { target: { value: 'nova.bsky.social' } });
  fireEvent.change(screen.getByTestId('bluesky-password-input'), { target: { value: 'secret' } });
  fireEvent.click(screen.getByTestId('bluesky-connect-button'));
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.setItem('social-hub-locale', 'pt');
  Object.assign(server, {
    personas: [persona('p-1', 'Ana', { youtube: ['UC1'], bluesky: ['did:1'] }), persona('p-2', 'Bruno', { youtube: ['UC2'] })],
    accounts: [youtube('UC1', 'Canal Ana'), bluesky('did:1', 'ana.bsky.social'), youtube('UC2', 'Canal Bruno'), bluesky('did:2', 'livre.bsky.social')],
    accountsStatus: 200,
    saveStatus: 200,
    onBlueskyConnect: () => undefined,
  });
  saved.length = 0;
  created.length = 0;
  deleted.length = 0;
  vi.mocked(useYouTubeOAuth).mockReturnValue({ startOAuth: vi.fn().mockResolvedValue(undefined), isLoading: false, error: null });
  vi.stubGlobal('fetch', vi.fn(respond));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Channels page — one block per persona', () => {
  it('shows the loading status on the first render while personas load', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
    renderPage();
    expect(screen.getByRole('status', { name: 'Carregando…' })).toBeInTheDocument();
  });

  it('shows the accounts loading status while the accounts load', async () => {
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname === '/api/account') return new Promise<Response>(() => undefined);
      return respond(input, init);
    }));
    renderPage();
    expect(await screen.findByRole('status', { name: 'Carregando contas…' })).toBeInTheDocument();
  });

  it('shows what each persona has, what it lacks and a link to the persona', async () => {
    renderPage();
    const ana = await card('Ana');
    expect(await within(ana).findByText('2 redes conectadas')).toBeInTheDocument();
    expect(within(ana).getByText('Canal Ana')).toBeInTheDocument();
    expect(within(ana).queryByText('Canal Bruno')).toBeNull();
    expect(within(ana).getByRole('heading', { name: 'Faltam 15 redes' })).toBeInTheDocument();
    expect(within(ana).queryByRole('button', { name: 'Adicionar YouTube a Ana' })).toBeNull();
    expect(within(ana).getByRole('button', { name: 'Adicionar LinkedIn a Ana' })).toBeEnabled();
    expect(within(ana).getByRole('link', { name: /Ana/ })).toHaveAttribute('href', '/personas/p-1');
    expect(within(await card('Bruno')).getByText('1 rede conectada')).toBeInTheDocument();
  });

  it('warns when a persona has no connected account, including stale and absent bindings', async () => {
    server.personas = [persona('p-1', 'Ana'), persona('p-2', 'Bruno', { youtube: ['gone'] })];
    renderPage();
    expect(await screen.findAllByText('Nenhuma conta ligada')).toHaveLength(2);
    expect(screen.getAllByRole('heading', { name: 'Faltam 17 redes' })).toHaveLength(2);
  });

  it('binds a free account in one click and keeps the other accounts', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Usar @livre.bsky.social do Bluesky em Bruno' }));
    expect(await within(await card('Bruno')).findByText('livre.bsky.social')).toBeInTheDocument();
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].personaId).toBe('p-2');
    expect(saved[0].accounts).toEqual({ ...emptyPersonaDefaultAccounts(), youtube: ['UC2'], bluesky: ['did:2'] });
  });

  it('removes a network without disconnecting the account, which becomes free again', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Tirar Bluesky de Ana' }));
    expect(await screen.findByRole('button', { name: 'Usar @ana.bsky.social do Bluesky em Ana' })).toBeInTheDocument();
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].accounts.bluesky).toEqual([]);
    expect(deleted).toEqual([]);
  });

  it('saves quick changes to one persona in order, each including the earlier one', async () => {
    server.accounts = [...server.accounts, { provider: 'threads', recordId: 'r-t', providerAccountId: 't1', accountName: 'livre', connectedAt: 0, lastUsed: 0 }];
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Usar @livre.bsky.social do Bluesky em Bruno' }));
    fireEvent.click(screen.getByRole('button', { name: 'Usar @livre do Threads em Bruno' }));
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1].accounts).toEqual({ ...emptyPersonaDefaultAccounts(), youtube: ['UC2'], bluesky: ['did:2'], threads: ['t1'] });
  });

  it('puts the network back and explains when saving fails', async () => {
    server.saveStatus = 500;
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Tirar Bluesky de Ana' }));
    expect(await screen.findByText('Não foi possível salvar as contas de publicação.')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Tirar Bluesky de Ana' })).toBeInTheDocument();
    expect(screen.queryByText('raw server text')).toBeNull();
  });

  it('asks before disconnecting the last account, because a persona needs one', async () => {
    renderPage();
    const bruno = await card('Bruno');
    fireEvent.click(await within(bruno).findByTestId('youtube-disconnect-button'));
    expect(within(bruno).queryByTestId('youtube-remove-button')).toBeNull();
    expect(await screen.findByTestId('confirm-dialog-detail')).toHaveTextContent('Canal Bruno');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(deleted).toEqual(['UC2']));
    expect(saved).toEqual([]);
  });

  it.each([
    ['unauthorized', /o YouTube recusou o acesso/],
    ['token_undecryptable', /não conseguimos mais ler o acesso salvo/],
    ['email_not_verified', /o email desta conta não está verificado/],
    ['account_suspended', /o YouTube informa que esta conta está suspensa/],
    ['insufficient_scopes', /faltam permissões para publicar/],
    ['invalid_site_url', /o endereço do site salvo está errado/],
    [undefined, /o acesso a esta conta deixou de funcionar/],
  ])('explains at the top of the persona why its account broke (%s)', async (statusReason, text) => {
    server.accounts = [youtube('UC1', 'Canal Ana', { status: 'error', statusReason }), bluesky('did:1', 'ana.bsky.social')];
    renderPage();
    const issues = await within(await card('Ana')).findByTestId('account-issues');
    expect(issues).toHaveTextContent('YouTube (Canal Ana):');
    expect(issues).toHaveTextContent(text);
    expect(screen.getAllByTestId('account-issues')).toHaveLength(1);
    expect(issues.compareDocumentPosition(screen.getAllByTestId('persona-networks')[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('explains a broken account that has no persona under the other accounts', async () => {
    server.accounts = [...server.accounts, { ...kick, status: 'error', statusReason: 'unauthorized' }];
    renderPage();
    expect(await screen.findByTestId('account-issues')).toHaveTextContent('Kick (Canal Kick): o Kick recusou o acesso');
  });

  it('explains a paused account that needs no action', async () => {
    server.accounts = [...server.accounts, { provider: '3speak', recordId: 'r-3s', providerAccountId: 's1', accountName: 'Projeto Europa', pausedReason: 'rc_quota', connectedAt: 0, lastUsed: 0 }];
    renderPage();
    expect(await screen.findByTestId('account-issues')).toHaveTextContent('3Speak (Projeto Europa): Pausado — RC a regenerar, retoma sozinho');
  });

  it('offers reconnect on a broken account', async () => {
    server.accounts = [youtube('UC1', 'Canal Ana', { status: 'error' }), bluesky('did:1', 'ana.bsky.social')];
    renderPage();
    const reconnect = await screen.findByTestId('youtube-reconnect-button');
    expect(reconnect).toHaveAttribute('title', 'Token inválido — volta a ligar.');
    fireEvent.click(reconnect);
    expect(vi.mocked(useYouTubeOAuth).mock.results.some(({ value }) => value.startOAuth.mock.calls.length > 0)).toBe(true);
  });
});

describe('Channels page — connecting a new account', () => {
  it('binds the new account only to the persona that asked for it', async () => {
    server.onBlueskyConnect = () => { server.accounts = [...server.accounts, bluesky('did:3', 'nova.bsky.social')]; };
    renderPage();
    await connectBluesky('Bruno');
    expect(await within(await card('Bruno')).findByText('nova.bsky.social')).toBeInTheDocument();
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ personaId: 'p-2', accounts: { bluesky: ['did:3'] } });
  });

  it('lets the person choose when one login brings several accounts', async () => {
    server.onBlueskyConnect = () => { server.accounts = [...server.accounts, bluesky('did:3', 'nova.bsky.social'), bluesky('did:4', 'outra.bsky.social')]; };
    renderPage();
    await connectBluesky('Bruno');
    expect(await screen.findByRole('button', { name: 'Usar @outra.bsky.social do Bluesky em Bruno' })).toBeInTheDocument();
    expect(saved).toEqual([]);
  });

  it('explains when the login brought no new account', async () => {
    server.personas = [persona('p-1', 'Ana', { youtube: ['UC1'] }), persona('p-3', 'Caio', { bluesky: ['did:1'] })];
    const { client, rerender } = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Adicionar YouTube a Caio' }));
    vi.mocked(useYouTubeOAuth).mockReturnValue({ startOAuth: vi.fn(), isLoading: true, error: null });
    rerender(tree(client));
    fireEvent.click(screen.getByRole('button', { name: 'Nova persona' }));
    vi.mocked(useYouTubeOAuth).mockReturnValue({ startOAuth: vi.fn(), isLoading: false, error: null });
    rerender(tree(client));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(await screen.findByText(/Nenhuma conta nova do YouTube foi conectada/)).toBeInTheDocument();
  });
});

describe('Channels page — other accounts', () => {
  it('lists only accounts without a persona, plus Kick', async () => {
    server.accounts = [...server.accounts, kick];
    renderPage();
    const section = (await screen.findByRole('heading', { name: 'Outras contas' })).closest('section') as HTMLElement;
    expect(within(section).getByText('livre.bsky.social')).toBeInTheDocument();
    expect(within(section).getByText('Canal Kick')).toBeInTheDocument();
    expect(within(section).queryByText('Canal Ana')).toBeNull();
    expect(within(section).queryByText('ana.bsky.social')).toBeNull();
    expect(within(section).getByTestId('bluesky-disconnect-button')).toBeInTheDocument();
    expect(screen.getByTestId('meta-restricted-notice')).toBeInTheDocument();
  });

  it('reports a failed account list once, keeps the personas and recovers on retry', async () => {
    server.accountsStatus = 500;
    renderPage();
    expect(await screen.findByText('Não foi possível carregar as contas.')).toBeInTheDocument();
    expect(await card('Ana')).toBeInTheDocument();
    expect(screen.queryByText('Nenhuma conta ligada')).toBeNull();
    expect(vi.mocked(trackClientEvent).mock.calls.filter(([event]) => event === 'account_list_failed')).toHaveLength(1);
    server.accountsStatus = 200;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByText('Canal Ana')).toBeInTheDocument();
  });
});

describe('Channels page — new persona', () => {
  it('creates a persona on the same page with the networks picked for it', async () => {
    renderPage();
    await card('Ana');
    await screen.findByText('Canal Ana');
    fireEvent.click(screen.getByRole('button', { name: 'Nova persona' }));
    const form = await screen.findByTestId('new-persona');
    fireEvent.click(within(form).getByRole('button', { name: 'Criar persona' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('Dê um nome para a persona.');
    fireEvent.change(within(form).getByRole('textbox'), { target: { value: ' Caio ' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Criar persona' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('Adicione pelo menos uma rede para criar a persona.');
    expect(created).toHaveLength(0);
    fireEvent.click(within(form).getByRole('button', { name: 'Usar @livre.bsky.social do Bluesky em Caio' }));
    expect(within(form).getByTestId('bluesky-remove-button')).toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: 'Criar persona' }));
    expect(await card('Caio')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('new-persona')).toBeNull());
    expect(created[0].get('name')).toBe('Caio');
    expect(JSON.parse(String(created[0].get('publishingAccounts')))).toEqual({ ...emptyPersonaDefaultAccounts(), bluesky: ['did:2'] });
    expect(queueGithubStarPrompt).not.toHaveBeenCalled();
  });

  it('refuses a name longer than 100 characters and accepts a 100-character name', async () => {
    renderPage();
    await card('Ana');
    await screen.findByText('Canal Ana');
    fireEvent.click(screen.getByRole('button', { name: 'Nova persona' }));
    const form = await screen.findByTestId('new-persona');
    fireEvent.change(within(form).getByRole('textbox'), { target: { value: 'a'.repeat(101) } });
    fireEvent.click(within(form).getByRole('button', { name: 'Criar persona' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('O nome da persona deve ter no máximo 100 caracteres.');
    expect(created).toHaveLength(0);

    const nameAtLimit = 'a'.repeat(100);
    fireEvent.change(within(form).getByRole('textbox'), { target: { value: nameAtLimit } });
    fireEvent.click(within(form).getByRole('button', {
      name: `Usar @livre.bsky.social do Bluesky em ${nameAtLimit}`,
    }));
    fireEvent.click(within(form).getByRole('button', { name: 'Criar persona' }));
    expect(await card(nameAtLimit)).toBeInTheDocument();
    expect(created[0].get('name')).toBe(nameAtLimit);
  });

  it('opens the form by itself for the first persona and queues the star prompt', async () => {
    server.personas = [];
    renderPage();
    const form = await screen.findByTestId('new-persona');
    expect(within(form).getByRole('heading', { name: 'Você ainda não tem personas' })).toBeInTheDocument();
    expect(within(form).queryByRole('button', { name: 'Cancelar' })).toBeNull();
    fireEvent.change(within(form).getByRole('textbox'), { target: { value: 'Ana' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Usar Canal Ana do YouTube em Ana' }));
    fireEvent.click(within(form).getByRole('button', { name: 'Criar persona' }));
    expect(await card('Ana')).toBeInTheDocument();
    expect(queueGithubStarPrompt).toHaveBeenCalledOnce();
  });
});
