import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string | number>) =>
      vars?.date === undefined ? key : `${key} ${String(vars.date)}`,
    locale: 'en',
    setLocale: vi.fn(),
  }),
}));

vi.mock('../../../metrics/metrics-row', () => ({
  MetricsRow: ({ title, row }: { title: string; row: { views: number | null; provisional: boolean } }) => (
    <li>{`${title} ${String(row.views)}${row.provisional ? ' provisional' : ''}`}</li>
  ),
}));

import { PostMetricsSection } from '../post-metrics-section';

const EMPTY = [
  { window: '24h' as const, entries: [] },
  { window: '7d' as const, entries: [] },
  { window: '28d' as const, entries: [] },
];

describe('PostMetricsSection', () => {
  it('shows the due date of each empty window, never a dateless not-collected', () => {
    render(<PostMetricsSection windows={EMPTY} accounts={[]} publishedAt="2026-12-08T12:00:00.000Z" />);
    expect(screen.getByText(/posts\.metricsDue/)).toHaveTextContent('Dec 9, 2026');
    fireEvent.click(screen.getByRole('tab', { name: 'metrics.window7d' }));
    expect(screen.getByText(/posts\.metricsDue/)).toHaveTextContent('Dec 15, 2026');
    fireEvent.click(screen.getByRole('tab', { name: 'metrics.window28d' }));
    expect(screen.getByText(/posts\.metricsDue/)).toHaveTextContent('Jan 5, 2027');
    expect(screen.queryByText('posts.metricsNotCollected')).not.toBeInTheDocument();
  });

  it('shows daily numbers with the due date while the window is empty', () => {
    render(
      <PostMetricsSection
        windows={EMPTY}
        accounts={[]}
        publishedAt="2026-12-08T12:00:00.000Z"
        daily={[{ provider: 'youtube', externalId: 'vid-1', views: 321, likes: 9, comments: 2, saves: null, collectedAt: '2026-12-08T20:00:00.000Z' }]}
      />,
    );
    expect(screen.getByText(/posts\.metricsDaily/)).toBeInTheDocument();
    expect(screen.getByText(/321/)).toBeInTheDocument();
    expect(screen.getByText(/posts\.metricsDue/)).toHaveTextContent('Dec 9, 2026');
  });

  it('explains a missing publish time and renders daily null views', () => {
    render(
      <PostMetricsSection
        windows={EMPTY}
        accounts={[]}
        daily={[{ provider: 'youtube', externalId: 'vid-1', views: null, likes: null, comments: null, saves: null, collectedAt: '2026-12-08T20:00:00.000Z' }]}
      />,
    );
    expect(screen.getByText('posts.metricsDueUnknown')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
  });

  it('renders collected provisional numbers without a due date', () => {
    const entry = {
      postId: 'u1', personaId: 'p1', provider: 'youtube' as const, accountId: 'ch1', externalId: 'vid-1',
      publishedAt: '2026-12-08T12:00:00.000Z', views: 42, likes: null, comments: null, saves: null,
      analyticsViews: null, engagedViews: null, stayedToWatchPct: null, averageViewDurationSeconds: null,
      averageViewPercentage: null, contentType: null, analyticsStatus: null,
      provisional: true, collected: true, collectedAt: '2026-12-09T12:00:00.000Z',
    };
    render(
      <PostMetricsSection
        windows={[{ window: '24h', entries: [entry] }, EMPTY[1], EMPTY[2]]}
        accounts={[]}
        publishedAt="2026-12-08T12:00:00.000Z"
      />,
    );
    expect(screen.getByText(/YouTube 42 provisional/)).toBeInTheDocument();
    expect(screen.queryByText(/posts\.metricsDue/)).not.toBeInTheDocument();
  });

  it('names a missing scope together with the due date', () => {
    const entry = {
      postId: 'u1', personaId: 'p1', provider: 'youtube' as const, accountId: 'ch1', externalId: 'vid-1',
      publishedAt: '2026-12-08T12:00:00.000Z', views: 10, likes: null, comments: null, saves: null,
      analyticsViews: null, engagedViews: null, stayedToWatchPct: null, averageViewDurationSeconds: null,
      averageViewPercentage: null, contentType: null, analyticsStatus: 'scope_missing' as const,
      provisional: false, collected: false, collectedAt: '2026-12-09T12:00:00.000Z',
    };
    render(
      <PostMetricsSection
        windows={[{ window: '24h', entries: [entry] }, EMPTY[1], EMPTY[2]]}
        accounts={[{ id: 'ch1', type: 'youtube', name: 'Projeto Europa' }]}
        publishedAt="2026-12-08T12:00:00.000Z"
      />,
    );
    expect(screen.getByText('posts.metricsScopeMissing')).toBeInTheDocument();
    expect(screen.getByText(/posts\.metricsDue/)).toHaveTextContent('Dec 9, 2026');
    expect(screen.getByText(/Projeto Europa 10/)).toBeInTheDocument();
  });
});
