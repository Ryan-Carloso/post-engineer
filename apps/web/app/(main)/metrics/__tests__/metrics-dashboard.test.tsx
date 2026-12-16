import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

vi.mock('@/lib/api', () => ({
  usePersonasQuery: vi.fn(),
  useSocialAccountsQuery: vi.fn(),
}));

const navigation = vi.hoisted(() => ({ search: new URLSearchParams(), replace: vi.fn() }));

vi.mock('next/navigation', () => ({
  useSearchParams: () => navigation.search,
  useRouter: () => ({ replace: navigation.replace }),
  usePathname: () => '/metrics',
}));

vi.mock('@/lib/experiments/comparison-query', () => ({
  usePromptComparisonQuery: vi.fn(() => ({
    isLoading: false,
    isError: false,
    isFetching: false,
    refetch: vi.fn(),
    data: { success: true, window: '7d', truncated: false, accounts: [] },
  })),
}));

vi.mock('@/lib/i18n/provider', () => {
  function I18nProvider({ children }: { children: ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  const useI18n = vi.fn(() => ({
    t: (key: string, vars?: Record<string, unknown>) => (vars === undefined ? key : `${key} ${JSON.stringify(vars)}`),
    locale: 'en',
    setLocale: vi.fn(),
  }));
  return { useI18n, I18nProvider };
});

vi.mock('@/lib/ui', () => ({
  AlertIcon: () => <span data-testid="icon-alert" />,
  ChartIcon: () => <span data-testid="icon-chart" />,
  SpinnerIcon: () => <span data-testid="icon-spinner" />,
}));

vi.mock('@/components/ui/retention-curve-chart', () => ({
  RetentionCurveChart: ({ points }: { points: unknown[] }) => <div data-testid="retention-curve">{points.length} points</div>,
}));

vi.mock('@/components/provider-icon', () => ({
  ProviderIcon: ({ provider }: { provider: string }) => <span data-testid={`provider-${provider}`} />,
}));

vi.mock('recharts', async () => {
  const { Children, cloneElement, isValidElement } = await vi.importActual<typeof import('react')>('react');
  function DatumButtons({ data, onClick }: { data?: Array<Record<string, unknown>>; onClick?: (data: unknown, index: number) => void }): ReactNode {
    return (
      <div>
        {(data ?? []).map((datum, index) => (
          <button
            key={index}
            type="button"
            onClick={() => onClick?.(datum, index)}
          >
            {String(datum.label ?? datum.day ?? index)} {String(datum.value)}
          </button>
        ))}
      </div>
    );
  }
  const nullComponent = (): null => null;
  return {
    Area: nullComponent,
    AreaChart: ({ data, children }: { data?: Array<Record<string, unknown>>; children?: ReactNode }) => (
      <div data-testid="area-chart"><DatumButtons data={data} />{children}</div>
    ),
    Bar: ({ chartData, onClick }: { chartData?: Array<Record<string, unknown>>; onClick?: (data: unknown, index: number) => void }) => (
      <DatumButtons data={chartData} onClick={onClick} />
    ),
    BarChart: ({ data, children }: { data?: Array<Record<string, unknown>>; children?: ReactNode }) => (
      <div data-testid="bar-chart">
        {Children.map(children, (child) => (isValidElement(child) ? cloneElement(child, { chartData: data } as Record<string, unknown>) : child))}
      </div>
    ),
    CartesianGrid: nullComponent,
    Cell: nullComponent,
    ComposedChart: ({ data, children }: { data?: Array<Record<string, unknown>>; children?: ReactNode }) => (
      <div data-testid="composed-chart">
        {Children.map(children, (child) => (isValidElement(child) ? cloneElement(child, { chartData: data } as Record<string, unknown>) : child))}
      </div>
    ),
    Line: nullComponent,
    ReferenceLine: nullComponent,
    Scatter: nullComponent,
    ScatterChart: ({ children }: { children?: ReactNode }) => <div data-testid="scatter-chart">{children}</div>,
    ZAxis: nullComponent,
    Pie: nullComponent,
    PieChart: ({ data, children }: { data?: Array<Record<string, unknown>>; children?: ReactNode }) => (
      <div data-testid="pie-chart"><DatumButtons data={data} />{children}</div>
    ),
    ResponsiveContainer: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    Legend: nullComponent,
    Tooltip: nullComponent,
    XAxis: nullComponent,
    YAxis: nullComponent,
  };
});

import { MetricsDashboard } from '../metrics-dashboard';
import { usePersonasQuery, useSocialAccountsQuery } from '@/lib/api';
import { useI18n } from '@/lib/i18n/provider';
import { usePromptComparisonQuery } from '@/lib/experiments/comparison-query';
import type { CoverageItem, MetricsRowView } from '@/lib/metrics/metrics-query';

function setLocale(locale: 'en' | 'pt'): void {
  vi.mocked(useI18n).mockReturnValue({
    t: (key: string, vars?: Record<string, unknown>) => (vars === undefined ? key : `${key} ${JSON.stringify(vars)}`),
    locale,
    setLocale: vi.fn(),
  } as never);
}

window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = () => false;
window.HTMLElement.prototype.setPointerCapture = () => {};
window.HTMLElement.prototype.releasePointerCapture = () => {};

const PERSONA_A = '11111111-2222-4333-8444-555555555555';
const PERSONA_B = '22222222-3333-4444-8555-666666666666';

const PUBLISHED_AT = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();

function row(overrides: Partial<MetricsRowView> = {}): MetricsRowView {
  return {
    postId: 'post-1', personaId: PERSONA_A, provider: 'youtube', accountId: 'UC1', externalId: 'v1',
    publishedAt: PUBLISHED_AT, views: 100, likes: 10, comments: 3, saves: 1, collectedAt: '2026-10-21T12:00:00Z',
    analyticsViews: null, engagedViews: null, stayedToWatchPct: null, averageViewDurationSeconds: null,
    averageViewPercentage: null, contentType: null, analyticsStatus: null, provisional: false, ageHours: null,
    ...overrides,
  };
}

function coverageItem(overrides: Partial<CoverageItem> = {}): CoverageItem {
  return {
    postId: 'post-9', personaId: PERSONA_A, provider: 'youtube', accountId: 'UC1', externalId: 'v9',
    reason: 'retrying',
    publishedAt: '2026-10-21T12:00:00.000Z',
    windowOpensAt: '2026-10-22T12:00:00.000Z', windowClosesAt: '2026-10-23T12:00:00.000Z',
    ...overrides,
  };
}

function renderPage(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MetricsDashboard personaId={PERSONA_A} />
    </QueryClientProvider>,
  );
}

function stubMetricsFetch(body: unknown, status = 200): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (input: unknown) => {
    const url = typeof input === 'string' ? input : String((input as { url?: unknown } | null)?.url ?? input);
    if (url.includes('/api/metrics/publish-failures')) {
      return new Response(JSON.stringify({ success: true, period: '28d', bars: [], total: 0, truncated: false }), { status: 200 });
    }
    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function lastFetchUrl(fetchMock: ReturnType<typeof vi.fn>): string {
  const calls = fetchMock.mock.calls as unknown as Array<[string]>;
  const urls = calls.map((call) => call[0]).filter((url) => !url.includes('/api/metrics/publish-failures'));
  return urls.length > 0 ? urls[urls.length - 1] : calls[calls.length - 1][0];
}

function activateTab(label: string): void {
  const trigger = screen.getByText(label);
  fireEvent.mouseDown(trigger);
  fireEvent.click(trigger);
}

const LIFE_WINDOW_TAB = {
  '3d': 'metrics.windowFirst3d',
  '7d': 'metrics.windowFirst7d',
  '28d': 'metrics.windowFirst28d',
} as const;

async function openLifeWindow(window: keyof typeof LIFE_WINDOW_TAB = '3d'): Promise<void> {
  const label = LIFE_WINDOW_TAB[window];
  activateTab(label);
  await waitFor(() => expect(screen.getByText(label)).toHaveAttribute('data-state', 'active'));
}

async function renderLifeWindow(): Promise<void> {
  renderPage();
  await openLifeWindow();
}

async function openFiltersSheet(): Promise<void> {
  fireEvent.click(screen.getByText('metrics.filtersButton'));
  await waitFor(() => expect(screen.getByText('metrics.filtersTitle')).toBeInTheDocument());
}

async function applyProviderFilter(label: string): Promise<void> {
  await openFiltersSheet();
  const user = userEvent.setup();
  await user.click(screen.getByLabelText('metrics.filterProvider'));
  const options = await screen.findAllByRole('option');
  const option = options.find((el) => el.textContent === label);
  expect(option).toBeDefined();
  await user.click(option as HTMLElement);
  fireEvent.click(screen.getByText('metrics.filtersApply'));
}

beforeEach(() => {
  navigation.search = new URLSearchParams();
  navigation.replace.mockClear();
  window.localStorage.clear();
  window.localStorage.setItem('metrics-view-mode', 'list');
  setLocale('en');
  vi.mocked(usePersonasQuery).mockReturnValue({
    data: [
      { id: PERSONA_A, name: 'Alpha' },
      { id: PERSONA_B, name: 'Beta' },
    ],
  } as never);
  vi.mocked(useSocialAccountsQuery).mockReturnValue({
    data: {
      accounts: [
        { provider: 'youtube', recordId: 'r1', channelId: 'UC1', channelName: 'Chan One' },
        { provider: 'instagram', recordId: 'r2', igUserId: 'ig1', username: 'me' },
      ],
    },
  } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('MetricsDashboard', () => {
  it('keeps every metrics request scoped to the selected persona', async () => {
    const fetchMock = stubMetricsFetch({ success: true, rows: [row()], truncated: false });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.tableTitle')).toBeInTheDocument());
    expect(lastFetchUrl(fetchMock)).toContain(`persona=${PERSONA_A}`);
    activateTab('metrics.windowFirst7d');
    await waitFor(() => expect(lastFetchUrl(fetchMock)).toContain('window=7d'));
    expect(lastFetchUrl(fetchMock)).toContain(`persona=${PERSONA_A}`);
    expect(lastFetchUrl(fetchMock)).not.toContain(PERSONA_B);
    expect(screen.queryByText('metrics.title')).toBeNull();
  });

  it('keeps the persona scope after the network filter is cleared', async () => {
    const fetchMock = stubMetricsFetch({ success: true, rows: [row()], truncated: false });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.tableTitle')).toBeInTheDocument());
    await applyProviderFilter('Instagram');
    await waitFor(() => expect(lastFetchUrl(fetchMock)).toContain('provider=instagram'));
    fireEvent.click(await screen.findByText('metrics.clearFilters'));
    await waitFor(() => expect(screen.queryByText('metrics.clearFilters')).toBeNull());
    const urls = fetchMock.mock.calls.map((call: unknown[]) => String(call[0])).filter((url) => url.includes('/api/metrics'));
    expect(urls.every((url) => url.includes(`persona=${PERSONA_A}`))).toBe(true);
    expect(urls.some((url) => url.includes(PERSONA_B))).toBe(false);
  });

  it('asks the experiments comparison for the selected persona only', async () => {
    navigation.search = new URLSearchParams('view=experiments');
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderPage();
    expect(await screen.findByText('experiments.empty')).toBeInTheDocument();
    expect(vi.mocked(usePromptComparisonQuery)).toHaveBeenLastCalledWith(expect.any(String), PERSONA_A);
  });

  it('shows a spinner while the first load is pending', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderPage();
    expect(screen.getByTestId('icon-spinner')).toBeInTheDocument();
    expect(screen.queryByText('metrics.title')).toBeNull();
  });

  it('switches to the experiments tab through the URL and keeps the performance view otherwise', () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderPage();
    expect(screen.getByText('metrics.tabPerformance')).toBeInTheDocument();
    expect(screen.queryByText('experiments.empty')).not.toBeInTheDocument();
    activateTab('metrics.tabExperiments');
    expect(navigation.replace).toHaveBeenCalledWith('/metrics?view=experiments', { scroll: false });
  });

  it('renders the experiments view when the URL selects it', async () => {
    navigation.search = new URLSearchParams('view=experiments');
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderPage();
    expect(await screen.findByText('experiments.empty')).toBeInTheDocument();
    expect(screen.queryByText('metrics.windowCaption')).not.toBeInTheDocument();
  });

  it('switching back to performance drops the view param and leaves a bare /metrics URL', () => {
    navigation.search = new URLSearchParams('view=experiments');
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderPage();
    activateTab('metrics.tabPerformance');
    expect(navigation.replace).toHaveBeenCalledWith('/metrics', { scroll: false });
  });

  it('switching tabs keeps the other query params', () => {
    navigation.search = new URLSearchParams('view=experiments&ref=nav');
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    renderPage();
    activateTab('metrics.tabPerformance');
    expect(navigation.replace).toHaveBeenCalledWith('/metrics?ref=nav', { scroll: false });
  });

  it('does not fetch the metrics while the experiments tab is open', async () => {
    navigation.search = new URLSearchParams('view=experiments');
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    renderPage();
    expect(await screen.findByText('experiments.empty')).toBeInTheDocument();
    expect(fetchMock.mock.calls.map((call: unknown[]) => String(call[0])).filter((url) => url.includes('/api/metrics'))).toEqual([]);
  });

  it('renders total tiles and the per-video rows sorted by views, highest first', async () => {
    const rows = [
      row(),
      row({
        postId: 'post-2', personaId: null, provider: 'instagram', accountId: 'ig1', externalId: 'v2',
        views: 300, likes: null, comments: null, saves: null,
      }),
      row({
        postId: 'post-3', personaId: PERSONA_B, provider: 'bluesky', accountId: 'did:plc:x', externalId: 'v3',
        views: null, likes: 5, comments: 0, saves: 0,
      }),
    ];
    stubMetricsFetch({ success: true, rows, truncated: false });
    await renderLifeWindow();

    await waitFor(() => expect(screen.getByText('metrics.statMeasurements')).toBeInTheDocument());
    expect(screen.getByText('metrics.statMeasurements')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('400')).toBeInTheDocument();
    expect(screen.getByText('19')).toBeInTheDocument();
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('300');
    expect(items[1]).toHaveTextContent('100');
    expect(items[2]).toHaveTextContent('metrics.notReported');
    expect(screen.getByText('Instagram · Oct 21, 2026')).toBeInTheDocument();
    expect(screen.queryByText('metrics.noAngle')).toBeNull();
    expect(screen.getAllByText('YouTube · Oct 21, 2026').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Alpha/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/metrics.noPersona/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Chan One/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/did:plc:x/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/metrics\.likesValue/).length).toBe(2);
  });

  it('shows 248 total views for the screenshot fixture', async () => {
    const rows = [3, 0, 134, 1, 0, 0, 110, 0].map((views, i) =>
      row({ postId: `post-${i}`, views, likes: 0, comments: 0, saves: 0 }),
    );
    stubMetricsFetch({ success: true, rows, truncated: false });
    await renderLifeWindow();

    await waitFor(() => expect(screen.getByText('248')).toBeInTheDocument());
    expect(screen.getByText('8')).toBeInTheDocument();
  });

  it('formats big totals with the en-US grouping', async () => {
    stubMetricsFetch({
      success: true,
      rows: [row({ views: 1200 }), row({ postId: 'post-2', views: 300 })],
      truncated: false,
    });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('1,500')).toBeInTheDocument());
  });

  it('formats big totals with the pt-BR grouping', async () => {
    setLocale('pt');
    stubMetricsFetch({
      success: true,
      rows: [row({ views: 1200 }), row({ postId: 'post-2', views: 300 })],
      truncated: false,
    });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('1.500')).toBeInTheDocument());
  });

  it('offers only the Network filter, because the persona is fixed', async () => {
    stubMetricsFetch({ success: true, rows: [row()], truncated: false });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.tableTitle')).toBeInTheDocument());
    expect(screen.queryByText('metrics.filterPersona')).toBeNull();
    await openFiltersSheet();
    expect(screen.queryByText('metrics.filterPersona')).toBeNull();
    expect(screen.getByText('metrics.filterProvider')).toBeInTheDocument();
    expect(screen.queryByText('metrics.filterAccount')).toBeNull();
    expect(screen.queryByText('metrics.filterAngle')).toBeNull();
  });

  it('switches between the list and the chart view, remembering the choice', async () => {
    window.localStorage.clear();
    stubMetricsFetch({
      success: true,
      rows: [row({ views: 1200 }), row({ postId: 'post-2', views: 300 })],
      truncated: false,
    });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.chartsOverTimeTitle')).toBeInTheDocument());
    expect(screen.queryByText('metrics.tableTitle')).toBeNull();
    expect(screen.getByText('metrics.chartsBreakdownTitle')).toBeInTheDocument();
    expect(screen.getByText('metrics.chartsTopTitle')).toBeInTheDocument();
    activateTab('metrics.viewList');
    expect(screen.getByText('metrics.tableTitle')).toBeInTheDocument();
    expect(screen.queryByText('metrics.chartsOverTimeTitle')).toBeNull();
    expect(window.localStorage.getItem('metrics-view-mode')).toBe('list');
    activateTab('metrics.viewChart');
    expect(screen.getByText('metrics.chartsOverTimeTitle')).toBeInTheDocument();
    expect(window.localStorage.getItem('metrics-view-mode')).toBe('chart');
  });

  it('opens in the chart view when it is the stored choice', async () => {
    window.localStorage.setItem('metrics-view-mode', 'chart');
    stubMetricsFetch({
      success: true,
      rows: [row({ views: 1200 }), row({ postId: 'post-2', views: 300 })],
      truncated: false,
    });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.chartsOverTimeTitle')).toBeInTheDocument());
  });

  it('opens in the list view when list is the stored choice', async () => {
    window.localStorage.setItem('metrics-view-mode', 'list');
    stubMetricsFetch({
      success: true,
      rows: [row({ views: 1200 })],
      truncated: false,
    });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.tableTitle')).toBeInTheDocument());
    expect(screen.queryByText('metrics.chartsOverTimeTitle')).toBeNull();
  });

  it('server render opens on the last 24 hours, not the life-window list or charts', () => {
    window.localStorage.setItem('metrics-view-mode', 'list');
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const html = renderToString(
      <QueryClientProvider client={client}>
        <MetricsDashboard personaId={PERSONA_A} />
      </QueryClientProvider>,
    );
    expect(html).toContain('metrics.last24h');
    expect(html).toContain('metrics.last24hCaption');
    expect(html).not.toContain('metrics.tableTitle');
    expect(html).not.toContain('metrics.chartsOverTimeTitle');
  });

  it('shows the truncation caption in the chart view when the payload was truncated', async () => {
    window.localStorage.clear();
    stubMetricsFetch({
      success: true,
      rows: [row({ views: 1200 }), row({ postId: 'post-2', views: 300 })],
      truncated: true,
    });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByRole('button', { name: /YouTube · Oct 21, 2026 1200/ })).toBeInTheDocument());
    expect(screen.getAllByText(/metrics\.chartsTruncated/)).toHaveLength(5);
  });

  it('shows the error state in the chart view when the metrics load fails', async () => {
    window.localStorage.clear();
    stubMetricsFetch({ success: false, error: 'nope' }, 500);
    await renderLifeWindow();
    await waitFor(() => expect(screen.getAllByText('metrics.loadError')).toHaveLength(5));
  });

  it('shows no truncation caption while the chart data is still loading', async () => {
    window.localStorage.clear();
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    await renderLifeWindow();
    await waitFor(() => expect(screen.getAllByText('metrics.chartsLoading')).toHaveLength(6));
    expect(screen.queryByText(/metrics\.chartsTruncated/)).toBeNull();
  });

  it('renders each list row with the scroll anchor id the charts use', async () => {
    stubMetricsFetch({
      success: true,
      rows: [row({ postId: 'post-1' }), row({ postId: 'post-2', provider: 'instagram', accountId: 'ig1', externalId: 'v2' })],
      truncated: false,
    });
    await renderLifeWindow();
    await waitFor(() => expect(document.getElementById('metric-row-post-1-youtube-v1')).toBeInTheDocument());
    expect(document.getElementById('metric-row-post-2-instagram-v2')).toBeInTheDocument();
  });

  it('shows no truncation caption in the list view when the payload was not truncated', async () => {
    stubMetricsFetch({ success: true, rows: [row()], truncated: false });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.tableTitle')).toBeInTheDocument());
    expect(screen.queryByText(/metrics\.truncated/)).toBeNull();
  });

  it('shows the chart view when localStorage throws', async () => {
    const getItem = vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    try {
      window.localStorage.clear();
      stubMetricsFetch({
        success: true,
        rows: [row({ views: 1200 })],
        truncated: false,
      });
      await renderLifeWindow();
      await waitFor(() => expect(screen.getByText('metrics.chartsOverTimeTitle')).toBeInTheDocument());
    } finally {
      getItem.mockRestore();
    }
  });

  it('clicking a top-videos bar shows the list without overwriting the saved preference', async () => {
    window.localStorage.clear();
    const scrolled: HTMLElement[] = [];
    const scrollIntoView = vi.fn(function scrollCapture(this: HTMLElement) {
      scrolled.push(this);
    });
    window.HTMLElement.prototype.scrollIntoView = scrollIntoView as never;
    stubMetricsFetch({
      success: true,
      rows: [row({ views: 1200 }), row({ postId: 'post-2', views: 300 })],
      truncated: false,
    });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.chartsOverTimeTitle')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByRole('button', { name: /YouTube · Oct 21, 2026 1200/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /YouTube · Oct 21, 2026 1200/ }));
    expect(screen.getByText('metrics.tableTitle')).toBeInTheDocument();
    expect(screen.queryByText('metrics.chartsOverTimeTitle')).toBeNull();
    expect(window.localStorage.getItem('metrics-view-mode')).toBeNull();
    expect(screen.getByText('metrics.viewList')).toHaveAttribute('data-state', 'active');
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' }));
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]?.id).toBe('metric-row-post-1-youtube-v1');
  });

  it('shows the coverage card below the list, with attention and waiting groups, and the as-of line', async () => {
    stubMetricsFetch({
      success: true, rows: [row()], truncated: false,
      coverage: [
        coverageItem({ reason: 'retrying' }),
        coverageItem({
          postId: 'post-10', provider: 'instagram', accountId: 'ig1', externalId: null,
          reason: 'publish-failed',
        }),
        coverageItem({ postId: 'post-11', accountId: 'unknown-acct', reason: 'pending' }),
      ],
      coverageTruncated: true, asOf: '2026-10-21T12:00:00Z',
    });
    await renderLifeWindow();

    await waitFor(() => expect(screen.getByText('metrics.coverageTitle')).toBeInTheDocument());
    expect(screen.getByText('metrics.coverageSummary {"count":3,"window":"3d"}')).toBeInTheDocument();
    expect(screen.getByText('metrics.coverageAttentionTitle')).toBeInTheDocument();
    expect(screen.getByText('metrics.coverageWaitingTitle')).toBeInTheDocument();
    expect(screen.getByText('metrics.coverageReasonRetrying')).toBeInTheDocument();
    expect(screen.getByText('metrics.coverageReasonPublishFailed')).toBeInTheDocument();
    expect(screen.getByText('metrics.coverageReasonPending')).toBeInTheDocument();
    expect(screen.getByText(/unknown-acct/)).toBeInTheDocument();
    expect(screen.getByText('metrics.coverageChartEmpty')).toBeInTheDocument();
    expect(screen.getAllByText(/metrics\.truncated/)).toHaveLength(2);
    expect(screen.getByText('metrics.coverageYoutubeHint')).toBeInTheDocument();
    expect(screen.getByText('metrics.coveragePublishFailedHint')).toBeInTheDocument();
    expect(screen.getByText(/metrics\.asOf/)).toBeInTheDocument();
    expect(screen.getAllByText(/metrics\.tableCollected/).length).toBeGreaterThan(0);
    const table = screen.getByText('metrics.tableTitle');
    const coverage = screen.getByText('metrics.coverageTitle');
    expect(table.compareDocumentPosition(coverage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('formats dates in pt-BR when the locale is pt', async () => {
    setLocale('pt');
    stubMetricsFetch({
      success: true, rows: [row()], truncated: false,
      coverage: [coverageItem({ reason: 'retrying' })],
      coverageTruncated: false, asOf: '2026-10-21T12:00:00Z',
    });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.coverageTitle')).toBeInTheDocument());
    expect(screen.getAllByText(/21 de out\. de 2026/).length).toBe(3);
  });

  it('shows empty coverage states when the window has no published videos', async () => {
    stubMetricsFetch({ success: true, rows: [row()], truncated: false, coverage: [], coverageByNetwork: [], coverageTruncated: false, asOf: '2026-10-21T12:00:00Z' });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.coverageTitle')).toBeInTheDocument());
    expect(screen.getByText('metrics.coverageChartEmpty')).toBeInTheDocument();
    expect(screen.getByText('metrics.coverageListEmpty')).toBeInTheDocument();
    expect(screen.queryByText(/metrics\.truncated/)).toBeNull();
    expect(screen.getByText(/metrics\.asOf/)).toBeInTheDocument();
  });

  it('shows one collected-share bar per network, and the truncated warning on the chart and the list', async () => {
    stubMetricsFetch({
      success: true, rows: [row()], truncated: false,
      coverage: [],
      coverageByNetwork: [
        { provider: 'youtube', collected: 8, waiting: 1, missed: 1, noTarget: 0, publishFailed: 0 },
        { provider: 'instagram', collected: 1, waiting: 0, missed: 0, noTarget: 0, publishFailed: 3 },
      ],
      coverageTruncated: true,
      asOf: '2026-10-21T12:00:00Z',
    });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('YouTube')).toBeInTheDocument());
    expect(screen.getByText('Instagram')).toBeInTheDocument();
    expect(screen.getByText('metrics.coverageCollectedShare {"pct":80,"count":10}')).toBeInTheDocument();
    expect(screen.getByText('metrics.coverageCollectedShare {"pct":25,"count":4}')).toBeInTheDocument();
    expect(screen.getByText('metrics.coverageSegmentCollected')).toBeInTheDocument();
    expect(screen.getByText('metrics.coverageListEmpty')).toBeInTheDocument();
    expect(screen.getAllByText(/metrics\.truncated/)).toHaveLength(2);
  });

  it('notes when the row cap truncated the result', async () => {
    stubMetricsFetch({ success: true, rows: [row()], truncated: true });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.truncated {"limit":500}')).toBeInTheDocument());
  });

  it('labels the three total tiles and dates the data only when an as-of time exists', async () => {
    stubMetricsFetch({ success: true, rows: [row()], truncated: false });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.statMeasurements')).toBeInTheDocument());
    expect(screen.getByText('metrics.statTotalViews')).toBeInTheDocument();
    expect(screen.getByText('metrics.statEngagement')).toBeInTheDocument();
    expect(screen.getByText('metrics.statMeasurementsHint')).toBeInTheDocument();
    expect(screen.getByText('metrics.statEngagementHint')).toBeInTheDocument();
    expect(screen.getByText('metrics.statMeasurements').parentElement?.querySelector('svg')).toBeNull();
    expect(screen.getByText('metrics.statTotalViews').parentElement?.querySelector('svg')).toBeNull();
    expect(screen.getByText('metrics.statEngagement').parentElement?.querySelector('svg')).toBeNull();
    expect(screen.getByText('metrics.windowCaption')).toBeInTheDocument();
    expect(screen.queryByText(/metrics\.asOf/)).toBeNull();
  });

  it('draws a hidden sparkline and a publish-day trend once three publish days exist', async () => {
    const published = (day: number): string => new Date(2026, 9, day, 12, 0, 0, 0).toISOString();
    stubMetricsFetch({
      success: true,
      rows: [
        row({ postId: 'a', externalId: 'a', publishedAt: published(19), views: 10, likes: 1, comments: 0, saves: 0 }),
        row({ postId: 'b', externalId: 'b', publishedAt: published(20), views: 20, likes: 1, comments: 0, saves: 0 }),
        row({ postId: 'c', externalId: 'c', publishedAt: published(21), views: 40, likes: 1, comments: 0, saves: 0 }),
      ],
      truncated: false,
    });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.statMeasurements')).toBeInTheDocument());
    expect(screen.getByText('metrics.statMeasurements').parentElement?.parentElement).toHaveClass('grid-cols-1', 'sm:grid-cols-3');
    for (const label of ['metrics.statMeasurements', 'metrics.statTotalViews', 'metrics.statEngagement']) {
      const tile = screen.getByText(label).parentElement;
      const svg = tile?.querySelector('svg');
      expect(svg).not.toBeNull();
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      expect(tile?.querySelector('.text-2xl')?.closest('svg')).toBeNull();
    }
    expect(screen.getByText('metrics.statMeasurements').parentElement).toHaveTextContent('3');
    expect(screen.getByText('metrics.statTotalViews').parentElement).toHaveTextContent('70');
    expect(screen.getByText('metrics.statEngagement').parentElement).toHaveTextContent('3');
    expect(screen.getAllByText('metrics.sparklineFlat')).toHaveLength(2);
    expect(screen.getByText('metrics.sparklineRising')).toBeInTheDocument();
    expect(screen.queryByText('metrics.statMeasurementsHint')).toBeNull();
    expect(screen.queryByText('metrics.statEngagementHint')).toBeNull();
    expect(screen.queryByText(/last 7/i)).toBeNull();
  });

  it('labels a falling views series across publish days', async () => {
    const published = (day: number): string => new Date(2026, 9, day, 12, 0, 0, 0).toISOString();
    stubMetricsFetch({
      success: true,
      rows: [
        row({ postId: 'a', externalId: 'a', publishedAt: published(19), views: 40, likes: 1, comments: 0, saves: 0 }),
        row({ postId: 'b', externalId: 'b', publishedAt: published(20), views: 20, likes: 1, comments: 0, saves: 0 }),
        row({ postId: 'c', externalId: 'c', publishedAt: published(21), views: 10, likes: 1, comments: 0, saves: 0 }),
      ],
      truncated: false,
    });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.sparklineFalling')).toBeInTheDocument());
    expect(screen.getAllByText('metrics.sparklineFlat')).toHaveLength(2);
    expect(screen.getByText('metrics.statTotalViews').parentElement?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('hides the total tiles when no videos were measured', async () => {
    stubMetricsFetch({ success: true, rows: [], truncated: false });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.empty')).toBeInTheDocument());
    expect(screen.queryByText('metrics.statMeasurements')).toBeNull();
  });

  it('shows the applied provider as a chip with the active-count badge, and removes it from the chip', async () => {
    const fetchMock = stubMetricsFetch({ success: true, rows: [row()], truncated: false });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.tableTitle')).toBeInTheDocument());
    await applyProviderFilter('Instagram');
    await waitFor(() => expect(lastFetchUrl(fetchMock)).toContain('provider=instagram'));
    expect(screen.getByText('Instagram')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'metrics.filtersActive {"count":1}' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'metrics.filtersRemoveFilter {"label":"Instagram"}' }));
    await waitFor(() => expect(screen.queryByText('Instagram')).toBeNull());
  });

  it('falls back to the unknown-persona copy for a persona id it does not know', async () => {
    stubMetricsFetch({ success: true, rows: [row({ personaId: 'unknown-persona' })], truncated: false });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText(/metrics\.unknownPersona/)).toBeInTheDocument());
  });

  it('shows the filtered empty state for a provider-only filter', async () => {
    stubMetricsFetch({ success: true, rows: [], truncated: false });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.empty')).toBeInTheDocument());
    await applyProviderFilter('Instagram');
    await waitFor(() => expect(screen.getByText('metrics.emptyFiltered')).toBeInTheDocument());
  });

  it('switches back to the 3d window', async () => {
    const fetchMock = stubMetricsFetch({ success: true, rows: [row()], truncated: false });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.tableTitle')).toBeInTheDocument());
    activateTab('metrics.windowFirst7d');
    await waitFor(() => expect(lastFetchUrl(fetchMock)).toBe(`/api/metrics?window=7d&persona=${PERSONA_A}`));
    activateTab('metrics.windowFirst3d');
    await waitFor(() => expect(screen.getByText('metrics.windowFirst3d')).toHaveAttribute('data-state', 'active'));
    expect(screen.getByText('metrics.windowFirst7d')).toHaveAttribute('data-state', 'inactive');
  });

  it('shows an error panel and retries on demand', async () => {
    const fetchMock = stubMetricsFetch({ success: false, error: 'nope' }, 500);
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.loadError')).toBeInTheDocument());
    expect(screen.getByRole('alert')).toBeInTheDocument();

    fetchMock.mockImplementation(async () => new Response(
      JSON.stringify({ success: true, rows: [row()], truncated: false }),
      { status: 200 },
    ));
    fireEvent.click(screen.getByText('metrics.retry'));
    await waitFor(() => expect(screen.getByText('metrics.statMeasurements')).toBeInTheDocument());
  });

  it('sends the window and the sheet filters to the API, and clears them from the chips', async () => {
    const fetchMock = stubMetricsFetch({
      success: true,
      rows: [row(), row({ postId: 'post-2', views: 50 })],
      truncated: false,
    });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.tableTitle')).toBeInTheDocument());
    expect(lastFetchUrl(fetchMock)).toBe(`/api/metrics?window=3d&persona=${PERSONA_A}`);

    activateTab('metrics.windowFirst7d');
    await waitFor(() => expect(lastFetchUrl(fetchMock)).toBe(`/api/metrics?window=7d&persona=${PERSONA_A}`));

    await applyProviderFilter('Instagram');
    await waitFor(() => expect(lastFetchUrl(fetchMock)).toContain('provider=instagram'));

    fireEvent.click(screen.getByText('metrics.clearFilters'));
    await waitFor(() => expect(screen.queryByText('metrics.clearFilters')).toBeNull());
    expect(lastFetchUrl(fetchMock)).toContain(`persona=${PERSONA_A}`);
  });

  it('offers the 28d window and fetches it', async () => {
    const fetchMock = stubMetricsFetch({ success: true, rows: [row()], truncated: false });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.tableTitle')).toBeInTheDocument());
    activateTab('metrics.windowFirst28d');
    await waitFor(() => expect(lastFetchUrl(fetchMock)).toBe(`/api/metrics?window=28d&persona=${PERSONA_A}`));
  });

  it('shows one reconnect prompt and "—" instead of zeros for a token without the Analytics scope', async () => {
    stubMetricsFetch({
      success: true,
      rows: [
        row({ analyticsStatus: 'scope_missing' }),
        row({ postId: 'post-2', analyticsStatus: 'scope_missing' }),
      ],
      truncated: false,
    });
    await renderLifeWindow();
    await waitFor(() => expect(screen.getByText('metrics.reconnectTitle')).toBeInTheDocument());
    expect(screen.getAllByText('metrics.reconnectTitle')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'metrics.reconnectAction' })).toHaveAttribute('href', '/accounts');
    expect(screen.getAllByText('metrics.reconnectNeeded')).toHaveLength(2);
    expect(screen.queryByText('0%')).toBeNull();
  });

  it('requests the last 24 hours by default and keeps persona and provider on that route', async () => {
    const fetchMock = stubMetricsFetch({ success: true, rows: [row()], truncated: false });
    renderPage();
    await waitFor(() => expect(lastFetchUrl(fetchMock)).toBe(`/api/metrics/last-24h?persona=${PERSONA_A}`));
    expect(screen.getByText('metrics.last24h')).toHaveAttribute('data-state', 'active');
    expect(screen.getByText('metrics.last24hCaption')).toBeInTheDocument();
    expect(screen.queryByText('metrics.windowCaption')).toBeNull();

    await applyProviderFilter('Instagram');
    await waitFor(() => expect(lastFetchUrl(fetchMock)).toContain('provider=instagram'));
    expect(lastFetchUrl(fetchMock)).toContain('/api/metrics/last-24h');
    expect(lastFetchUrl(fetchMock)).toContain(`persona=${PERSONA_A}`);
    expect(lastFetchUrl(fetchMock)).not.toContain(PERSONA_B);
    expect(lastFetchUrl(fetchMock)).not.toContain('window=');
    expect(lastFetchUrl(fetchMock)).not.toContain('account=');
  });
});
