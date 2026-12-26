import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const chart = vi.hoisted(() => ({ requested: vi.fn(), download: Promise.resolve() }));

vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: (key: string) => key, locale: 'en', setLocale: vi.fn() }) }));

vi.mock('@/lib/ui', () => ({ SpinnerIcon: () => <span data-testid="icon-spinner" /> }));

vi.mock('@/components/ui/retention-curve-chart', async () => {
  chart.requested();
  await chart.download;
  return { RetentionCurveChart: ({ points }: { points: unknown[] }) => <div data-testid="retention-curve">{points.length} points</div> };
});

vi.mock('@/components/provider-icon', () => ({ ProviderIcon: () => null }));

import { MetricsRow } from '../metrics-row';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('loads the chart only when the person opens the curve, holding its height until it shows', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(
    { success: true, points: [{ ratio: 0.01, audienceWatchRatio: 1, relativeRetentionPerformance: null }], drop: null, provisional: false },
  ))));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ul>
        <MetricsRow
          row={{
            postId: 'post-1', personaId: null, provider: 'youtube', accountId: 'UC1', externalId: 'v1',
            publishedAt: '2026-10-20T12:00:00Z', views: 100, likes: 10, comments: 3, saves: 1, collectedAt: '2026-10-21T12:00:00Z',
            analyticsViews: null, engagedViews: null, stayedToWatchPct: null, averageViewDurationSeconds: null,
            averageViewPercentage: null, contentType: 'VIDEO_ON_DEMAND', analyticsStatus: 'ok', provisional: false, ageHours: null,
          }}
          title="myth"
          subtitle="Alpha"
          formatNumber={String}
          formatDate={String}
        />
      </ul>
    </QueryClientProvider>,
  );
  const toggle = screen.getByRole('button', { name: 'metrics.curveShow' });
  expect(chart.requested).not.toHaveBeenCalled();

  let finishDownload = (): void => {};
  chart.download = new Promise((resolve) => { finishDownload = resolve; });
  fireEvent.click(toggle);
  expect(await screen.findByText('metrics.curveNoDrop')).toBeInTheDocument();
  expect(chart.requested).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('icon-spinner').parentElement).toHaveClass('h-56');
  expect(screen.queryByTestId('retention-curve')).toBeNull();

  finishDownload();
  expect(await screen.findByTestId('retention-curve')).toHaveTextContent('1 points');
  expect(screen.queryByTestId('icon-spinner')).toBeNull();
});
