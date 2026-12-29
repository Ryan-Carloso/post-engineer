import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SlotRow } from '@/lib/api';

const navigation = vi.hoisted(() => ({ search: '', replace: vi.fn() }));
const access = vi.hoisted(() => ({ active: true }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: navigation.replace }),
  usePathname: () => '/posts',
  useSearchParams: () => new URLSearchParams(navigation.search),
}));
vi.mock('@/lib/access-query', () => ({ useAccessQuery: () => ({ data: { active: access.active } }) }));

import { I18nProvider } from '@/lib/i18n/provider';
import PostsPage from '../page';

const NOW = new Date(2030, 5, 15, 12, 0);
const FAILURE = { provider: 'youtube', accountId: 'a1', status: 'failed', notice: '' } as const;

interface Backend {
  slots: SlotRow[];
  schedules: unknown[];
  personas: { id: string; name: string }[];
  accounts: unknown[];
  keys: unknown[];
  hasAnyPost: boolean;
  rangeOk: boolean;
  personasOk: boolean;
  retryOk: boolean;
  truncated: boolean;
  mutes: unknown[];
  held: boolean;
}

let backend: Backend;
let requests: string[];

function at(dayOffset: number, hour = 9): string {
  return new Date(2030, 5, 15 + dayOffset, hour).toISOString();
}

function row(id: string, overrides: Partial<SlotRow> = {}): SlotRow {
  return { id, schedule_id: 's1', slot_at: at(1), status: 'ready', title: `Post ${id}`, ...overrides };
}

function schedule(id: string, personaId: string | null, providers: string[] = ['youtube', 'bluesky']): unknown {
  return { id, persona_id: personaId, providers, days_of_week: [], timezone: 'UTC', active: true };
}

function inRange(url: string): SlotRow[] {
  const params = new URL(url, 'http://localhost').searchParams;
  const from = Date.parse(String(params.get('from')));
  const to = Date.parse(String(params.get('to')));
  return backend.slots.filter((slot) => Date.parse(slot.slot_at) >= from && Date.parse(slot.slot_at) < to);
}

function embeddedSchedule(scheduleId: string): unknown {
  const found = (backend.schedules as { id: string; persona_id: string | null; providers: string[] }[])
    .find((entry) => entry.id === scheduleId);
  return found === undefined ? null : { personaId: found.persona_id, providers: found.providers, accountIds: [] };
}

function answer(url: string, method: string): { ok: boolean; body: unknown } {
  if (method === 'POST') return { ok: backend.retryOk, body: backend.retryOk ? { success: true, status: 'ready' } : { success: false } };
  if (url.startsWith('/api/schedule/status?from=')) {
    const slots = inRange(url).map((slot) => ({ ...slot, schedule: embeddedSchedule(slot.schedule_id) }));
    return { ok: backend.rangeOk, body: { success: backend.rangeOk, slots, truncated: backend.truncated, mutes: backend.mutes } };
  }
  if (url.startsWith('/api/schedule/status')) return { ok: true, body: { success: true, upcoming: [], recent: [], hasAnyPost: backend.hasAnyPost } };
  if (url === '/api/comment-notices') return { ok: true, body: { success: true, notices: [] } };
  if (url === '/api/schedule') return { ok: true, body: { success: true, schedules: backend.schedules } };
  if (url === '/api/persona/list') return { ok: backend.personasOk, body: { authenticated: true, personas: backend.personas } };
  if (url === '/api/account') return { ok: true, body: { authenticated: true, accounts: backend.accounts } };
  if (url === '/api/api-keys') return { ok: true, body: { keys: backend.keys } };
  throw new Error(`unexpected request ${method} ${url}`);
}

function show(): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const tree = (): React.ReactElement => (
    <QueryClientProvider client={client}><I18nProvider><PostsPage /></I18nProvider></QueryClientProvider>
  );
  const view = render(tree());
  navigation.replace.mockImplementation((url: string) => {
    navigation.search = url.split('?')[1] ?? '';
    view.rerender(tree());
  });
  return client;
}

function onPhone(): void {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
}

const days = (): HTMLElement[] => screen.getAllByTestId('week-day');
const postTimes = (day: HTMLElement): (string | null)[] =>
  within(day).queryAllByTestId('week-post').map((post) => post.querySelector('time')?.textContent ?? null);

async function openWeek(): Promise<HTMLElement[]> {
  await waitFor(() => expect(screen.getAllByTestId('week-post').length).toBeGreaterThan(0));
  return days();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  navigation.search = '';
  access.active = true;
  navigation.replace.mockReset();
  requests = [];
  backend = {
    slots: [],
    schedules: [schedule('s1', 'p1'), schedule('s2', 'p2', ['youtube'])],
    personas: [{ id: 'p1', name: 'Luna' }, { id: 'p2', name: 'Atlas' }],
    accounts: [{ provider: 'youtube', recordId: 'r1', channelId: 'c1', channelName: 'Canal', connectedAt: 0, lastUsed: 0 }],
    keys: [],
    hasAnyPost: true,
    rangeOk: true,
    personasOk: true,
    retryOk: true,
    truncated: false,
    mutes: [],
    held: false,
  };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    requests.push(`${method} ${input}`);
    if (backend.held) return new Promise<Response>(() => {});
    const { ok, body } = answer(input, method);
    return new Response(JSON.stringify(body), { status: ok ? 200 : 400, headers: { 'content-type': 'application/json' } });
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('7 days', () => {
  it('opens on seven days from today, each with its posts by time', async () => {
    backend.slots = [row('late', { slot_at: at(1, 18) }), row('early', { slot_at: at(1, 8) }), row('today', { slot_at: at(0, 20) }), row('far', { slot_at: at(7) })];
    show();
    const week = await openWeek();
    expect(week.map((day) => day.dataset.day)).toEqual([
      '2030-06-15', '2030-06-16', '2030-06-17', '2030-06-18', '2030-06-19', '2030-06-20', '2030-06-21',
    ]);
    expect(postTimes(week[0])).toEqual(['20:00']);
    expect(postTimes(week[1])).toEqual(['08:00', '18:00']);
    expect(within(week[1]).getByText('2 posts')).toBeInTheDocument();
    expect(within(week[2]).getByText('sem posts')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '7 dias' })).toHaveAttribute('aria-selected', 'true');
  });

  it('links each post to its page and names its persona and networks', async () => {
    backend.slots = [row('a')];
    show();
    await openWeek();
    const post = screen.getByTestId('week-post');
    expect(post).toHaveAttribute('href', '/posts/a');
    expect(post).toHaveTextContent('Post a');
    expect(post).toHaveTextContent('Luna');
    expect(within(post).getAllByRole('img').map((icon) => icon.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['youtube', 'bluesky']));
  });

  it("folds today's published posts and unfolds them on request", async () => {
    backend.slots = [row('done1', { status: 'published', slot_at: at(0, 7) }), row('done2', { status: 'published', slot_at: at(0, 8) }), row('next', { slot_at: at(0, 20) })];
    show();
    const [today] = await openWeek();
    expect(postTimes(today)).toEqual(['20:00']);
    fireEvent.click(within(today).getByRole('button', { name: '2 já publicados' }));
    expect(postTimes(today)).toEqual(['07:00', '08:00', '20:00']);
  });

  it('never folds published posts of another day or under a status filter', async () => {
    navigation.search = 'status=published&day=2030-06-14';
    backend.slots = [row('y', { status: 'published', slot_at: at(-1) }), row('t', { status: 'published', slot_at: at(0, 7) })];
    show();
    await openWeek();
    expect(screen.getAllByTestId('week-post')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /já publicado/ })).not.toBeInTheDocument();
  });

  it('says on the card why a post failed', async () => {
    backend.slots = [row('bad', { status: 'failed', slot_at: at(0, 8), providerFailures: [{ ...FAILURE, code: 'upload_limit', requiresUser: false }] })];
    show();
    await openWeek();
    expect(screen.getByTestId('week-post-reason')).toHaveTextContent(/limite de envios/);
  });

  it('shows a post that retries on its own as a quiet status, not as an error', async () => {
    backend.slots = [row('moving', { status: 'publishing', slot_at: at(0, 8), providerFailures: [{ ...FAILURE, status: 'retrying', code: 'upload_limit', requiresUser: false }] })];
    show();
    await openWeek();
    expect(screen.getByTestId('week-post')).toHaveTextContent('Tentando de novo sozinho');
    expect(screen.queryByTestId('week-post-reason')).not.toBeInTheDocument();
  });

  it('shows a post that failed on a muted cause without alarm, on the week and on the month', async () => {
    backend.mutes = [{ provider: FAILURE.provider, accountId: FAILURE.accountId, code: 'upload_limit', accountName: null }];
    backend.slots = [row('muted', { status: 'failed', slot_at: at(0, 8), providerFailures: [{ ...FAILURE, code: 'upload_limit', requiresUser: true }] })];
    show();
    await openWeek();
    expect(screen.queryByTestId('week-post-reason')).not.toBeInTheDocument();
    expect(screen.getByTestId('week-post')).toHaveTextContent('Falhou');
    fireEvent.click(screen.getByRole('tab', { name: 'Mês' }));
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Mês' }));
    await waitFor(() => expect(document.querySelector('[data-posts-calendar-month]')).not.toBeNull());
    expect(screen.queryByText(/falhou/)).not.toBeInTheDocument();
  });

  it('keeps showing the failure that needs the owner next to one that retries', async () => {
    backend.slots = [row('mixed', { status: 'publishing', slot_at: at(0, 8), providerFailures: [
      { ...FAILURE, status: 'retrying', code: 'upload_limit', requiresUser: false },
      { ...FAILURE, provider: 'bluesky', code: 'content_rejected', requiresUser: true },
    ] })];
    show();
    await openWeek();
    expect(screen.getByTestId('week-post-reason')).toHaveTextContent(/Bluesky recusou/);
    expect(screen.getByTestId('week-post-reason')).not.toHaveTextContent(/limite de envios/);
  });

  it('shows the account notice on a post that is still publishing', async () => {
    backend.slots = [row('moving', { status: 'publishing', slot_at: at(0, 8), userNotices: [{ provider: 'youtube', accountId: 'a1', code: 'token_expired', requiresUser: true, notice: '' }] })];
    show();
    await openWeek();
    expect(screen.getByTestId('week-post-reason')).toHaveTextContent(/reconectada/);
  });

  it('gives a failed post without a reported reason a plain one', async () => {
    backend.slots = [row('bad', { status: 'expired', slot_at: at(0, 8), title: null })];
    show();
    await openWeek();
    expect(screen.getByTestId('week-post-reason')).toHaveTextContent('Esta publicação expirou.');
  });

  it('names posts without a persona and posts of a removed one', async () => {
    backend.schedules = [schedule('s1', null), schedule('s2', 'gone')];
    backend.slots = [row('a'), row('b', { schedule_id: 's2', slot_at: at(2) })];
    show();
    await openWeek();
    const [none, removed] = screen.getAllByTestId('week-post');
    expect(none).toHaveTextContent('Sem persona');
    expect(removed).toHaveTextContent('Persona removida');
  });

  it('moves seven days at a time and comes back to today', async () => {
    backend.slots = [row('a'), row('next', { slot_at: at(8) })];
    show();
    await openWeek();
    expect(screen.queryByRole('button', { name: 'Ir para hoje' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Próximos 7 dias' }));
    expect(navigation.replace).toHaveBeenLastCalledWith('/posts?day=2030-06-22', { scroll: false });
    expect(await screen.findByText('Post next')).toBeInTheDocument();
    expect(days()[0].dataset.day).toBe('2030-06-22');
    fireEvent.click(screen.getByRole('button', { name: 'Ir para hoje' }));
    expect(navigation.replace).toHaveBeenLastCalledWith('/posts', { scroll: false });
    expect(days()[0].dataset.day).toBe('2030-06-15');
  });

  it('falls back to today on a day that does not exist', async () => {
    navigation.search = 'view=calendar&day=2030-02-31';
    backend.slots = [row('a')];
    show();
    expect((await openWeek())[0].dataset.day).toBe('2030-06-15');
  });

  it('picks a day from the strip on a phone and lists only that day', async () => {
    onPhone();
    backend.slots = [row('a', { slot_at: at(0, 20) }), row('b', { slot_at: at(2, 10) })];
    show();
    expect(await screen.findByText('Post a')).toBeInTheDocument();
    expect(days()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /17 de junho, 1 post/ }));
    expect(screen.getByText('Post b')).toBeInTheDocument();
    expect(screen.queryByText('Post a')).not.toBeInTheDocument();
  });

  it('starts the new day after midnight without a reload', async () => {
    backend.slots = [row('a')];
    const client = show();
    await openWeek();
    vi.setSystemTime(new Date(2030, 5, 16, 0, 1));
    backend.slots = [row('a'), row('b')];
    await act(() => client.invalidateQueries());
    await waitFor(() => expect(days()[0].dataset.day).toBe('2030-06-16'));
  });
});

describe('month', () => {
  beforeEach(() => {
    navigation.search = 'view=month';
  });

  const cell = (key: string): HTMLElement => {
    const button = document.querySelector<HTMLElement>(`button[data-date="${key}"]`);
    if (button === null) throw new Error(`no cell ${key}`);
    return button;
  };

  it('sums each day as one photo per persona with its number', async () => {
    backend.slots = [row('a'), row('b', { schedule_id: 's2' }), row('c', { slot_at: at(1, 15) }), row('d', { slot_at: at(1, 17), status: 'failed' })];
    show();
    await waitFor(() => expect(within(cell('2030-06-16')).getAllByTestId('month-persona')).toHaveLength(2));
    expect(within(cell('2030-06-16')).getAllByTestId('month-persona').map((mark) => [mark.title, mark.lastElementChild?.textContent])).toEqual([['Luna', '3'], ['Atlas', '1']]);
    expect(cell('2030-06-16')).toHaveAccessibleName(/16 de junho, Luna: 3, Atlas: 1, 1 falhou/);
  });

  it('draws only the days of the month, with today marked', async () => {
    show();
    await screen.findByText(/Nenhuma publicação em Junho de 2030/);
    expect(document.querySelectorAll('button[data-date]')).toHaveLength(30);
    expect(cell('2030-06-15').className).toContain('bg-brand-soft');
    expect(cell('2030-06-14').className).not.toContain('bg-brand-soft');
  });

  it('opens the seven days from the picked day', async () => {
    backend.slots = [row('a', { slot_at: at(5) })];
    show();
    await screen.findByTestId('month-persona');
    fireEvent.click(cell('2030-06-20'));
    expect(navigation.replace).toHaveBeenLastCalledWith('/posts?day=2030-06-20', { scroll: false });
    expect((await openWeek())[0].dataset.day).toBe('2030-06-20');
  });

  it('walks the months and returns to the current one', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Próximo mês' }));
    expect(navigation.replace).toHaveBeenLastCalledWith('/posts?view=month&day=2030-07-01', { scroll: false });
    expect(await screen.findByText('Nenhuma publicação em Julho de 2030')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mês anterior' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenLastCalledWith('/posts?view=month', { scroll: false }));
  });

  it('switches from the tabs', async () => {
    show();
    fireEvent.mouseDown(await screen.findByRole('tab', { name: '7 dias' }), { button: 0 });
    expect(navigation.replace).toHaveBeenLastCalledWith('/posts', { scroll: false });
  });
});

describe('what needs the person', () => {
  it('no longer renders the attention list on the posts page — it lives in the notifications panel', async () => {
    backend.slots = [row('ok'), row('bad', { status: 'failed', slot_at: at(-1), providerFailures: [{ ...FAILURE, code: 'transient', requiresUser: false }] })];
    show();
    await openWeek();
    expect(screen.queryByTestId('home-attention')).not.toBeInTheDocument();
    expect(screen.queryByTestId('attention-row')).not.toBeInTheDocument();
  });
});

describe('filters', () => {
  it('filters posts and problems by persona from the chips', async () => {
    backend.slots = [row('a'), row('b', { schedule_id: 's2' }), row('bad', { status: 'failed', slot_at: at(-1) })];
    show();
    await openWeek();
    expect(screen.queryByTestId('home-attention')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Atlas/, pressed: false }));
    expect(navigation.replace).toHaveBeenLastCalledWith('/posts?persona=p2', { scroll: false });
    expect(screen.getByText('Post b')).toBeInTheDocument();
    expect(screen.queryByText('Post a')).not.toBeInTheDocument();
    expect(screen.queryByTestId('home-attention')).not.toBeInTheDocument();
  });

  it('keeps a covered failure hidden when the covering twin belongs to a filtered-out persona', async () => {
    backend.slots = [
      row('a'),
      row('bad', {
        status: 'failed',
        slot_at: at(-1),
        title: 'Same video',
        mediaRef: 'upload-1',
        providerFailures: [{ ...FAILURE, code: 'upload_limit', requiresUser: true }],
      }),
      row('twin', {
        schedule_id: 's2',
        status: 'published',
        slot_at: at(-1),
        title: 'Same video',
        mediaRef: 'upload-1',
        publishLinks: [{ provider: 'youtube', accountId: 'a1', url: 'https://youtube.com/watch?v=1' }],
      }),
    ];
    show();
    await openWeek();
    expect(screen.queryByTestId('home-attention')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Luna/, pressed: false }));
    expect(navigation.replace).toHaveBeenLastCalledWith('/posts?persona=p1', { scroll: false });
    expect(screen.queryByTestId('home-attention')).not.toBeInTheDocument();
  });

  it('keeps the no-persona chip while that filter is on, even with no such post in view', async () => {
    navigation.search = 'persona=%5E%40none';
    backend.slots = [row('a')];
    show();
    expect(await screen.findByRole('button', { name: 'Sem persona' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('filters by network and says when nothing matches', async () => {
    navigation.search = 'provider=bluesky';
    backend.slots = [row('a'), row('b', { schedule_id: 's2' })];
    show();
    await openWeek();
    expect(screen.getAllByTestId('week-post')).toHaveLength(1);
    act(() => navigation.replace('/posts?provider=mastodon'));
    expect(await screen.findByText('Nenhum post para este filtro.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }));
    expect(screen.getAllByTestId('week-post')).toHaveLength(2);
  });
});

describe('loading, errors and new accounts', () => {
  it('claims nothing while the posts load', async () => {
    backend.held = true;
    show();
    expect(await screen.findByText('Carregando as publicações…')).toBeInTheDocument();
    expect(screen.queryByText('sem posts')).not.toBeInTheDocument();
    expect(screen.queryByText('Nenhum post nestes 7 dias.')).not.toBeInTheDocument();
  });

  it('claims no empty days while the next seven load', async () => {
    backend.slots = [row('a')];
    show();
    await openWeek();
    backend.held = true;
    fireEvent.click(screen.getByRole('button', { name: 'Próximos 7 dias' }));
    expect(days()[0].dataset.day).toBe('2030-06-22');
    expect(screen.queryByText('sem posts')).not.toBeInTheDocument();
    expect(screen.queryByText('Nenhum post nestes 7 dias.')).not.toBeInTheDocument();
    expect(screen.queryByTestId('week-post')).not.toBeInTheDocument();
  });

  it.each(['rangeOk', 'personasOk'] as const)('explains a failed load (%s) and recovers with one button', async (part) => {
    backend[part] = false;
    backend.slots = [row('a')];
    show();
    const retry = await screen.findByRole('button', { name: 'Tentar de novo' });
    expect(screen.getByRole('combobox', { name: 'Status' })).toBeDisabled();
    backend[part] = true;
    fireEvent.click(retry);
    expect(await screen.findByText('Post a')).toBeInTheDocument();
  });

  it('warns when there are more posts than the page reads', async () => {
    backend.truncated = true;
    backend.slots = [row('a')];
    show();
    expect(await screen.findByText(/mais publicações do que o limite de 1000/)).toBeInTheDocument();
  });

  it('reads the personas again when a post belongs to a persona it does not know yet', async () => {
    backend.schedules = [schedule('s1', 'p1'), schedule('s2', 'gone')];
    backend.slots = [row('a'), row('b', { schedule_id: 's2' })];
    show();
    await openWeek();
    await waitFor(() => expect(requests.filter((request) => request === 'GET /api/persona/list').length).toBeGreaterThan(1));
  });

  it('reads the posts again once access is gone', async () => {
    backend.slots = [row('a')];
    show();
    await openWeek();
    const reads = (): number => requests.filter((request) => request.includes('/api/schedule/status?from=')).length;
    const before = reads();
    access.active = false;
    act(() => navigation.replace('/posts'));
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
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

  it('keeps the calendar for someone whose posts are only older', async () => {
    show();
    expect(await screen.findByText('Nenhum post nestes 7 dias.')).toBeInTheDocument();
    expect(screen.queryByTestId('start-steps')).not.toBeInTheDocument();
  });
});
