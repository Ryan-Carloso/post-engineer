import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const logClientError = vi.hoisted(() => vi.fn());

vi.mock('@/lib/client-logger', () => ({ logClientError }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: (key: string) => key, locale: 'en', setLocale: vi.fn() }) }));
vi.mock('@/components/provider-icon', () => ({ ProviderIcon: () => null }));
vi.mock('@/components/ui/retention-curve-chart', () => {
  throw new Error('chunk failed');
});

import { MetricsRow } from '../metrics-row';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('keeps a chart that fails to download inside its own row', async () => {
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

  fireEvent.click(screen.getByRole('button', { name: 'metrics.curveShow' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('metrics.curveError');
  expect(screen.getByText('myth')).toBeInTheDocument();
  expect(logClientError).toHaveBeenCalledWith('[metrics] retention chart failed to load', expect.any(Error));
});
