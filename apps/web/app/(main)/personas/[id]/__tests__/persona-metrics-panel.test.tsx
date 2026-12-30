import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const search = vi.hoisted(() => ({ value: new URLSearchParams() }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/personas/p-1',
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => search.value,
}));

vi.mock('../persona-metrics-chart', () => ({
  PROVIDER_CHART_COLORS: { youtube: '#ff0033', instagram: '#e1306c' },
  WHOP_CHART_COLOR: '#6741ff',
  PersonaMetricsChart: ({ series }: { series: Array<{ key: string; label: string; total: number; hasData?: boolean; note?: string }> }) => (
    <ul data-testid="chart-legend">
      {series.map((entry) => {
        const total = entry.hasData === false ? '' : ` ${entry.total}`;
        const note = entry.note ? ` ${entry.note}` : '';
        return <li key={entry.key}>{`${entry.label}${total}${note}`}</li>;
      })}
    </ul>
  ),
}));

import { I18nProvider } from '@/lib/i18n/provider';
import { PersonaMetricsPanel } from '../persona-metrics-panel';

const BODY = {
  success: true,
  period: '7d',
  days: ['2026-12-26'],
  networks: [{ provider: 'youtube', views: [159], interactions: [64], dataThrough: '2026-12-26' }],
  posts: [{
    postId: 'post-1', provider: 'youtube', externalId: 'abc123',
    publishedAt: '2026-11-01T10:00:00.000Z', title: 'Old video', views: 159,
  }],
  whop: { connected: true, days: ['2026-12-26'], sales: [2], totalSales: 2, revenue: [{ currency: 'usd', gross: '58.00' }] },
};

let failNext = false;
let requests: string[];
let body: unknown = BODY;

function show(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <I18nProvider><PersonaMetricsPanel personaId="p-1" /></I18nProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  requests = [];
  failNext = false;
  body = BODY;
  search.value = new URLSearchParams();
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    requests.push(input);
    if (failNext) return new Response(JSON.stringify({ success: false }), { status: 500 });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PersonaMetricsPanel', () => {
  it('shows the views total, the network legend and the posts gaining views now', async () => {
    show();
    expect(await screen.findByTestId('persona-metrics-panel')).toBeVisible();
    expect((await screen.findAllByText('159')).length).toBeGreaterThan(0);
    expect(screen.getByTestId('chart-legend')).toHaveTextContent('YouTube 159');
    const row = screen.getByRole('link', { name: /Old video/ });
    expect(row).toHaveAttribute('href', '/posts/post-1');
    expect(requests[0]).toContain('/api/metrics/persona-series?persona=p-1&period=7d');
  });

  it('shows every metric total at once and a dash for a metric nobody reported', async () => {
    body = { ...BODY, networks: [{ provider: 'youtube', views: [159], interactions: [null], dataThrough: '2026-12-26' }] };
    show();
    await screen.findByRole('link', { name: /Old video/ });
    expect(screen.getByRole('button', { name: 'Visualizações' })).toHaveAccessibleDescription('159');
    expect(screen.getByRole('button', { name: 'Interações' })).toHaveAccessibleDescription('—');
    expect(screen.getByRole('button', { name: 'Vendas Whop' })).toHaveAccessibleDescription('2');
  });

  it('shows zero sales only when Whop is connected', async () => {
    body = { ...BODY, whop: { connected: false, days: ['2026-12-26'], sales: [0], totalSales: 0, revenue: [] } };
    show();
    expect(await screen.findByRole('button', { name: /Vendas Whop/ })).toHaveTextContent('—');
    cleanup();
    body = { ...BODY, whop: { connected: true, days: ['2026-12-26'], sales: [0], totalSales: 0, revenue: [] } };
    show();
    await waitFor(() => expect(screen.getByRole('button', { name: /Vendas Whop/ })).toHaveTextContent('0'));
  });

  it('switches the big number and the chart to Whop sales with revenue', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Vendas Whop' }));
    expect(await screen.findByText('58.00 USD')).toBeVisible();
    expect(screen.getByTestId('chart-legend')).toHaveTextContent('Whop 2');
  });

  it('switches the chart to interactions totals', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Interações' }));
    expect(screen.getByTestId('chart-legend')).toHaveTextContent('YouTube 64');
  });

  it('refetches with the selected period', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: '30 dias' }));
    await waitFor(() => expect(requests.some((request) => request.includes('period=30d'))).toBe(true));
  });

  it('offers no 24h filter', async () => {
    show();
    await screen.findByTestId('chart-legend');
    expect(screen.queryByRole('button', { name: '24h' })).not.toBeInTheDocument();
  });

  it('loads the dates picked in the calendar, whichever is picked first', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T12:00:00.000Z') });
    try {
      show();
      fireEvent.click(await screen.findByRole('button', { name: 'Escolher datas' }));
      const day = (date: number): HTMLElement => {
        const label = new Date(2026, 11, date).toLocaleDateString();
        const button = document.querySelector<HTMLElement>(`[data-day="${label}"]`);
        if (button === null) throw new Error(`day ${label} not shown`);
        return button;
      };
      expect(day(29)).toBeDisabled();
      fireEvent.click(day(20));
      expect(screen.getByText('Agora escolha o último dia.')).toBeVisible();
      fireEvent.click(day(3));
      await waitFor(() => expect(requests.at(-1)).toContain('period=custom&from=2026-12-03&to=2026-12-20'));
      const picked = screen.getByRole('button', { name: /3 de dez.* – 20 de dez/ });
      expect(picked).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: '7 dias' })).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(screen.getByRole('button', { name: '7 dias' }));
      expect(await screen.findByRole('button', { name: 'Escolher datas' })).toHaveAttribute('aria-pressed', 'false');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the views-now empty note when no post gained views', async () => {
    body = { ...BODY, posts: [] };
    show();
    expect(await screen.findByText('Nenhum post ganhou visualizações neste período.')).toBeVisible();
    expect(screen.getByTestId('chart-legend')).toHaveTextContent('YouTube 159');
  });

  it('falls back to the provider and publish date when a post has no title', async () => {
    body = { ...BODY, posts: [{ ...BODY.posts[0], title: null }] };
    show();
    const row = await screen.findByRole('link', { name: /YouTube,/ });
    expect(row).toHaveAttribute('href', '/posts/post-1');
  });

  it('caps the views-now list at five posts', async () => {
    const posts = Array.from({ length: 7 }, (_, index) => ({
      postId: `post-${index}`, provider: 'youtube', externalId: `ext-${index}`,
      publishedAt: '2026-11-01T10:00:00.000Z', title: `Video ${index}`, views: 100 - index,
    }));
    body = { ...BODY, posts };
    show();
    expect(await screen.findByRole('link', { name: /Video 0/ })).toBeVisible();
    expect(screen.getAllByRole('link', { name: /Video / })).toHaveLength(5);
    expect(screen.queryByRole('link', { name: /Video 5/ })).not.toBeInTheDocument();
  });

  it('shows every revenue currency on the sales metric', async () => {
    body = {
      ...BODY,
      whop: { connected: true, days: ['2026-12-26'], sales: [3], totalSales: 3, revenue: [{ currency: 'usd', gross: '58.00' }, { currency: 'eur', gross: '10.50' }] },
    };
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Vendas Whop' }));
    expect(await screen.findByText('58.00 USD')).toBeVisible();
    expect(screen.getByText('10.50 EUR')).toBeVisible();
  });

  it('honours the metric and period from the URL', async () => {
    search.value = new URLSearchParams('metric=sales&period=30d');
    show();
    expect(await screen.findByText('58.00 USD')).toBeVisible();
    expect(requests[0]).toContain('period=30d');
    expect(screen.getByRole('button', { name: 'Vendas Whop' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '30 dias' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('ignores an unknown metric in the URL and defaults to views', async () => {
    search.value = new URLSearchParams('metric=bogus&period=year');
    show();
    expect((await screen.findAllByText('159')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Visualizações' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '7 dias' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows the empty state for views when only Whop sales exist, and the sales when switched', async () => {
    body = { ...BODY, networks: [], posts: [] };
    show();
    expect(await screen.findByText('Ainda não há métricas para esta persona.')).toBeVisible();
    expect(screen.queryByText('Nenhum post ganhou visualizações neste período.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Vendas Whop' }));
    expect(await screen.findByText('58.00 USD')).toBeVisible();
    expect(screen.getByTestId('chart-legend')).toHaveTextContent('Whop 2');
  });

  it('shows the sales chart instead of the empty state when Whop is connected with zero sales', async () => {
    body = { ...BODY, whop: { connected: true, days: ['2026-12-26'], sales: [0], totalSales: 0, revenue: [] } };
    search.value = new URLSearchParams('metric=sales');
    show();
    expect(await screen.findByTestId('chart-legend')).toHaveTextContent('Whop 0');
    expect(screen.queryByText('Ainda não há métricas para esta persona.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Vendas Whop' })).toHaveAccessibleDescription('0');
  });

  it('shows the empty state for interactions when only views were recorded', async () => {
    body = { ...BODY, networks: [{ provider: 'youtube', views: [159], interactions: [null], dataThrough: '2026-12-26' }] };
    show();
    expect((await screen.findAllByText('159')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Interações' }));
    expect(await screen.findByText('Ainda não há métricas para esta persona.')).toBeVisible();
  });

  it('marks a bound network without snapshots as having no daily data yet in the legend', async () => {
    body = {
      ...BODY,
      networks: [
        { provider: 'youtube', views: [159], interactions: [64], dataThrough: '2026-12-26' },
        { provider: 'instagram', views: [null], interactions: [null], dataThrough: null },
      ],
    };
    show();
    expect(await screen.findByTestId('chart-legend')).toHaveTextContent('Instagram sem dados diários ainda');
    expect(screen.getByTestId('chart-legend')).toHaveTextContent('YouTube 159');
  });

  it('shows the legend with the no-daily-data note when every bound network lacks snapshots', async () => {
    body = {
      ...BODY,
      networks: [{ provider: 'instagram', views: [null], interactions: [null], dataThrough: null }],
      posts: [],
    };
    show();
    expect(await screen.findByTestId('chart-legend')).toHaveTextContent('Instagram sem dados diários ainda');
    expect(screen.queryByText('Ainda não há métricas para esta persona.')).not.toBeInTheDocument();
  });

  it('says a network gives no views, even with likes collected, and still counts its interactions', async () => {
    body = {
      ...BODY,
      networks: [
        { provider: 'bluesky', views: [null], interactions: [3], dataThrough: '2026-12-26', siteUrl: 'https://bsky.app/x' },
        { provider: 'mastodon', views: [null], interactions: [null], dataThrough: null },
      ],
    };
    show();
    const legend = await screen.findByTestId('chart-legend');
    expect(legend).toHaveTextContent('Bluesky sem visualizações aqui, toque no nome para ver no site');
    expect(legend).toHaveTextContent('Mastodon sem visualizações aqui');
    fireEvent.click(screen.getByRole('button', { name: 'Interações' }));
    expect(screen.getByTestId('chart-legend')).toHaveTextContent('Bluesky 3');
    expect(screen.getByTestId('chart-legend')).toHaveTextContent('Mastodon sem dados diários ainda');
  });

  it('notes the data-through date in the legend when a network lags behind the window end', async () => {
    body = {
      ...BODY,
      days: ['2026-12-24', '2026-12-25', '2026-12-26'],
      networks: [{ provider: 'youtube', views: [10, null, null], interactions: [2, null, null], dataThrough: '2026-12-24' }],
    };
    show();
    expect(await screen.findByTestId('chart-legend')).toHaveTextContent(/YouTube 10 dados completos até 24 de dez/);
  });

  it('shows an error with a retry when the series cannot be loaded', async () => {
    failNext = true;
    show();
    expect(await screen.findByRole('alert')).toBeVisible();
    failNext = false;
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    expect((await screen.findAllByText('159')).length).toBeGreaterThan(0);
  });
});
