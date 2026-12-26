import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SlotRow } from '@/lib/api';

const navigation = vi.hoisted(() => ({ search: '', replace: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: navigation.replace }),
  usePathname: () => '/posts',
  useSearchParams: () => new URLSearchParams(navigation.search),
}));
vi.mock('../calendar-view', () => ({ CalendarView: () => <p>calendar-view</p> }));

import { I18nProvider } from '@/lib/i18n/provider';
import PostsPage from '../page';

const NOW = new Date(2030, 5, 15, 12, 0);
const FAILURE = { provider: 'youtube', accountId: 'a1', status: 'failed', notice: '' } as const;

interface Backend {
  slots: SlotRow[];
  personas: { id: string; name: string }[];
  accounts: unknown[];
  keys: unknown[];
  hasAnyPost: boolean;
  rangeOk: boolean;
  retryOk: boolean;
}

let backend: Backend;
let requests: string[];

function at(dayOffset: number, hour = 9): string {
  return new Date(2030, 5, 15 + dayOffset, hour).toISOString();
}

function row(id: string, overrides: Partial<SlotRow> = {}): SlotRow {
  return { id, schedule_id: 's1', slot_at: at(1), status: 'ready', title: `Post ${id}`, ...overrides };
}

function schedule(id: string, personaId: string): unknown {
  return { id, persona_id: personaId, providers: ['youtube', 'bluesky'], days_of_week: [], timezone: 'UTC', active: true };
}

function answer(url: string, method: string): { ok: boolean; body: unknown } {
  if (method === 'POST') return { ok: backend.retryOk, body: backend.retryOk ? { success: true, status: 'ready' } : { success: false } };
  if (url.startsWith('/api/schedule/status?from=')) return { ok: backend.rangeOk, body: { success: backend.rangeOk, slots: backend.slots } };
  if (url.startsWith('/api/schedule/status')) return { ok: true, body: { success: true, upcoming: [], recent: [], hasAnyPost: backend.hasAnyPost } };
  if (url === '/api/schedule') return { ok: true, body: { success: true, schedules: [schedule('s1', 'p1'), schedule('s2', 'p2')] } };
  if (url === '/api/persona/list') return { ok: true, body: { authenticated: true, personas: backend.personas } };
  if (url === '/api/account') return { ok: true, body: { authenticated: true, accounts: backend.accounts } };
  if (url === '/api/api-keys') return { ok: true, body: { keys: backend.keys } };
  throw new Error(`unexpected request ${method} ${url}`);
}

function show(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider><PostsPage /></I18nProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  navigation.search = '';
  navigation.replace.mockClear();
  requests = [];
  backend = {
    slots: [],
    personas: [{ id: 'p1', name: 'Luna' }, { id: 'p2', name: 'Atlas' }],
    accounts: [{ provider: 'youtube', recordId: 'r1', channelId: 'c1', channelName: 'Canal', connectedAt: 0, lastUsed: 0 }],
    keys: [],
    hasAnyPost: true,
    rangeOk: true,
    retryOk: true,
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    requests.push(`${method} ${input}`);
    const { ok, body } = answer(input, method);
    return new Response(JSON.stringify(body), { status: ok ? 200 : 400, headers: { 'content-type': 'application/json' } });
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('home', () => {
  it('opens on what comes next, grouped by day in words', async () => {
    backend.slots = [row('a', { slot_at: at(0, 18) }), row('b'), row('c', { status: 'published', slot_at: at(-1), published_at: at(-1) })];
    show();
    expect(await screen.findByRole('heading', { level: 1, name: '2 posts a caminho' })).toBeInTheDocument();
    const upcoming = within(screen.getByTestId('home-upcoming'));
    expect(upcoming.getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Hoje', 'Amanhã']);
    const first = upcoming.getByRole('link', { name: /Post a/ });
    expect(first).toHaveAttribute('href', '/posts/a');
    expect(first).toHaveTextContent('Luna');
    expect(within(first).getAllByRole('img').map((icon) => icon.getAttribute('aria-label'))).toEqual(['youtube', 'bluesky']);
    expect(within(screen.getByTestId('home-recent')).getByRole('link', { name: /Post c/ })).toBeInTheDocument();
    expect(screen.queryByTestId('home-attention')).not.toBeInTheDocument();
  });

  it('puts what needs the person first and retries it in place', async () => {
    backend.slots = [row('ok'), row('bad', { status: 'failed', slot_at: at(-1), providerFailures: [{ ...FAILURE, code: 'transient', requiresUser: false }] })];
    show();
    expect(await screen.findByRole('heading', { level: 1, name: '1 post precisa de você' })).toBeInTheDocument();
    const attention = within(screen.getByTestId('home-attention'));
    backend.slots = [row('ok'), row('bad', { slot_at: at(-1) })];
    fireEvent.click(attention.getByRole('button', { name: 'Tentar de novo' }));
    await waitFor(() => expect(requests).toContain('POST /api/schedule/slots/bad/retry'));
    await waitFor(() => expect(screen.queryByTestId('home-attention')).not.toBeInTheDocument());
  });

  it('says so when the retry is refused, after putting the post back', async () => {
    backend.retryOk = false;
    backend.slots = [row('bad', { status: 'failed', slot_at: at(-1) })];
    show();
    fireEvent.click(within(await screen.findByTestId('home-attention')).getByRole('button', { name: 'Tentar de novo' }));
    expect(await within(await screen.findByTestId('home-attention')).findByRole('alert')).toBeInTheDocument();
  });

  it('sends a dead connection to the networks instead of offering a retry', async () => {
    backend.slots = [row('bad', {
      status: 'failed',
      slot_at: at(-1),
      userNotices: [{ provider: 'youtube', accountId: 'a1', code: 'token_expired', requiresUser: true, notice: '' }],
    })];
    show();
    const attention = within(await screen.findByTestId('home-attention'));
    expect(attention.getByRole('link', { name: 'Reconectar' })).toHaveAttribute('href', '/personas#networks');
    expect(attention.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows three problems and reveals the others on request', async () => {
    backend.slots = Array.from({ length: 5 }, (_, index) => row(`f${index}`, { status: 'failed', slot_at: at(-1, index) }));
    show();
    const attention = within(await screen.findByTestId('home-attention'));
    expect(attention.getAllByTestId('attention-row')).toHaveLength(3);
    fireEvent.click(attention.getByRole('button', { name: 'Mostrar mais 2' }));
    expect(attention.getAllByTestId('attention-row')).toHaveLength(5);
  });

  it('filters by persona from the chips', async () => {
    backend.slots = [row('a'), row('b', { schedule_id: 's2' })];
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Atlas/ }));
    expect(screen.getByRole('link', { name: /Post b/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Post a/ })).not.toBeInTheDocument();
    expect(navigation.replace).toHaveBeenCalledWith('/posts?persona=p2', { scroll: false });
  });

  it('shows no persona chips for a single persona', async () => {
    backend.personas = [{ id: 'p1', name: 'Luna' }];
    backend.slots = [row('a')];
    show();
    await screen.findByTestId('home-upcoming');
    expect(screen.queryByRole('group', { name: 'Filtrar por persona' })).not.toBeInTheDocument();
  });

  it('walks a new account through the first steps, marking what is done', async () => {
    backend.hasAnyPost = false;
    backend.keys = [{ id: 'k1', revokedAt: null }];
    backend.personas = [];
    show();
    const steps = within(await screen.findByTestId('start-steps')).getAllByRole('listitem');
    await waitFor(() => expect(steps.map((step) => step.dataset.done)).toEqual(['true', 'false', 'true']));
    expect(within(steps[1]).getByRole('link')).toHaveAttribute('href', '/persona');
    expect(screen.queryByRole('link', { name: 'Criar o primeiro post' })).not.toBeInTheDocument();
  });

  it('offers the first post once there is a network and a persona', async () => {
    backend.hasAnyPost = false;
    show();
    expect(await screen.findByRole('link', { name: 'Criar o primeiro post' })).toHaveAttribute('href', '/posts/new');
  });

  it('never shows the first steps to someone whose posts are only older', async () => {
    show();
    expect(await screen.findByRole('heading', { level: 1, name: 'Nada agendado ainda' })).toBeInTheDocument();
    expect(screen.queryByTestId('start-steps')).not.toBeInTheDocument();
  });

  it('explains a failed load and recovers with one button', async () => {
    backend.rangeOk = false;
    show();
    const retry = await screen.findByRole('button', { name: 'Tentar de novo' });
    backend.rangeOk = true;
    backend.slots = [row('a')];
    fireEvent.click(retry);
    expect(await screen.findByRole('link', { name: /Post a/ })).toBeInTheDocument();
  });

  it('keeps the calendar one tap away', async () => {
    navigation.search = 'view=calendar';
    show();
    expect(screen.getByText('calendar-view')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Calendário' })).toHaveAttribute('aria-selected', 'true');
  });
});
