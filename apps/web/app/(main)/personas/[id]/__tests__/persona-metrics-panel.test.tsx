import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const search = vi.hoisted(() => ({ value: new URLSearchParams() }));

vi.mock('next/navigation', () => ({
  usePathname: () => '/personas/p-1',
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => search.value,
}));

vi.mock('../persona-metrics-chart', () => ({
  PROVIDER_CHART_COLORS: { youtube: '#ff0033' },
  WHOP_CHART_COLOR: '#6741ff',
  PersonaMetricsChart: ({ series }: { series: Array<{ key: string; label: string; total: number }> }) => (
    <ul data-testid="chart-legend">
      {series.map((entry) => (
        <li key={entry.key}>{`${entry.label} ${entry.total}`}</li>
      ))}
    </ul>
  ),
}));

import { I18nProvider } from '@/lib/i18n/provider';
import { PersonaMetricsPanel } from '../persona-metrics-panel';

const BODY = {
  success: true,
  period: '24h',
  days: ['2026-12-26'],
  networks: [{ provider: 'youtube', views: [159], interactions: [64] }],
  posts: [{
    postId: 'post-1', provider: 'youtube', externalId: 'abc123',
    publishedAt: '2026-11-01T10:00:00.000Z', title: 'Old video', views: 159,
  }],
  whop: { connected: true, sales: [2], totalSales: 2, revenue: [{ currency: 'usd', gross: '58.00' }] },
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
    expect(requests[0]).toContain('/api/metrics/persona-series?persona=p-1&period=24h');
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
    fireEvent.click(await screen.findByRole('button', { name: '7 dias' }));
    await waitFor(() => expect(requests.some((request) => request.includes('period=7d'))).toBe(true));
  });

  it('shows the empty state for views when only Whop sales exist, and the sales when switched', async () => {
    body = { ...BODY, networks: [], posts: [] };
    show();
    expect(await screen.findByText('Ainda não há métricas para esta persona.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Vendas Whop' }));
    expect(await screen.findByText('58.00 USD')).toBeVisible();
    expect(screen.getByTestId('chart-legend')).toHaveTextContent('Whop 2');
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
