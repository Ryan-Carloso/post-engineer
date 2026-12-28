import '@testing-library/jest-dom/vitest';

const __nav = vi.hoisted(() => ({ search: new URLSearchParams(), replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => __nav.search,
  usePathname: () => '/test',
  useRouter: () => ({ replace: __nav.replace, push: __nav.push }),
}));
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string | number>) => {
      if (vars?.date !== undefined) return `${key} ${String(vars.date)}`;
      if (vars?.range !== undefined) return `${key} ${String(vars.range)}`;
      return key;
    },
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
  { window: '3d' as const, entries: [] },
  { window: '7d' as const, entries: [] },
  { window: '28d' as const, entries: [] },
];

describe('PostMetricsSection', () => {
  it('switches the metrics window through one shared segmented control', () => {
    render(<PostMetricsSection windows={EMPTY} accounts={[]} publishedAt="2026-12-08T12:00:00.000Z" />);
    const list = screen.getByRole('tablist', { name: 'posts.metricsWindows' });
    expect(list.querySelector('[data-sliding-highlight]')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((tab) => tab.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    fireEvent.click(screen.getByRole('tab', { name: 'posts.metricsRange7d' }));
    expect(screen.getAllByRole('tab').map((tab) => tab.getAttribute('aria-selected'))).toEqual(['false', 'true', 'false']);
  });

  it('shows the due date of each empty window, never a dateless not-collected', () => {
    render(<PostMetricsSection windows={EMPTY} accounts={[]} publishedAt="2026-12-08T12:00:00.000Z" />);
    expect(screen.getByText(/posts\.metricsDue/)).toHaveTextContent('Dec 11, 2026');
    fireEvent.click(screen.getByRole('tab', { name: 'posts.metricsRange7d' }));
    expect(screen.getByText(/posts\.metricsDue/)).toHaveTextContent('Dec 15, 2026');
    fireEvent.click(screen.getByRole('tab', { name: 'posts.metricsRange28d' }));
    expect(screen.getByText(/posts\.metricsDue/)).toHaveTextContent('Jan 5, 2027');
    expect(screen.queryByText('posts.metricsNotCollected')).not.toBeInTheDocument();
  });

  it('charts daily numbers while the window is empty', () => {
    render(
      <PostMetricsSection
        windows={EMPTY}
        accounts={[]}
        publishedAt="2026-12-08T12:00:00.000Z"
        daily={[{ provider: 'youtube', externalId: 'vid-1', views: 321, likes: 9, comments: 2, saves: null, collectedAt: '2026-12-08T20:00:00.000Z' }]}
      />,
    );
    expect(screen.getByRole('img', { name: /posts\.metricsChartViews/ })).toBeInTheDocument();
    expect(screen.getAllByText(/321/).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/posts\.metricsDue/)).toBeNull();
  });

  it('charts daily views for the last 3D, 7D and 28D ranges', () => {
    const daily = [
      { provider: 'youtube' as const, externalId: 'vid-1', views: 100, likes: null, comments: null, saves: null, collectedAt: '2026-12-01T12:00:00.000Z', snapshotDate: '2026-12-01' },
      { provider: 'youtube' as const, externalId: 'vid-1', views: 200, likes: null, comments: null, saves: null, collectedAt: '2026-12-07T12:00:00.000Z', snapshotDate: '2026-12-07' },
      { provider: 'youtube' as const, externalId: 'vid-1', views: 300, likes: 9, comments: 2, saves: null, collectedAt: '2026-12-08T12:00:00.000Z', snapshotDate: '2026-12-08' },
      { provider: 'instagram' as const, externalId: 'ig-1', views: 50, likes: null, comments: null, saves: null, collectedAt: '2026-12-08T12:00:00.000Z', snapshotDate: '2026-12-08' },
    ];
    const { container } = render(
      <PostMetricsSection windows={EMPTY} accounts={[]} publishedAt="2026-12-01T12:00:00.000Z" daily={daily} />,
    );
    expect(screen.getByRole('img', { name: 'posts.metricsChartViews posts.metricsRange3d' })).toBeInTheDocument();
    expect(container.querySelectorAll('rect')).toHaveLength(2);
    expect(screen.getByText('350')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'posts.metricsRange7d' }));
    expect(screen.getByRole('img', { name: 'posts.metricsChartViews posts.metricsRange7d' })).toBeInTheDocument();
    expect(container.querySelectorAll('rect')).toHaveLength(2);
    fireEvent.click(screen.getByRole('tab', { name: 'posts.metricsRange28d' }));
    expect(screen.getByRole('img', { name: 'posts.metricsChartViews posts.metricsRange28d' })).toBeInTheDocument();
    expect(container.querySelectorAll('rect')).toHaveLength(3);
    expect(screen.queryByText(/posts\.metricsDue/)).toBeNull();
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
      averageViewPercentage: null, contentType: null, ageHours: 72, analyticsStatus: null,
      provisional: true, collected: true, collectedAt: '2026-12-09T12:00:00.000Z',
    };
    render(
      <PostMetricsSection
        windows={[{ window: '3d', entries: [entry] }, EMPTY[1], EMPTY[2]]}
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
      averageViewPercentage: null, contentType: null, ageHours: 72, analyticsStatus: 'scope_missing' as const,
      provisional: false, collected: false, collectedAt: '2026-12-09T12:00:00.000Z',
    };
    render(
      <PostMetricsSection
        windows={[{ window: '3d', entries: [entry] }, EMPTY[1], EMPTY[2]]}
        accounts={[{ id: 'ch1', type: 'youtube', name: 'Projeto Europa' }]}
        publishedAt="2026-12-08T12:00:00.000Z"
      />,
    );
    expect(screen.getByText('posts.metricsScopeMissing')).toBeInTheDocument();
    expect(screen.getByText(/posts\.metricsDue/)).toHaveTextContent('Dec 11, 2026');
    expect(screen.getByText(/Projeto Europa 10/)).toBeInTheDocument();
  });

  it('lists the live count with its read time and views per day', () => {
    render(
      <PostMetricsSection
        windows={EMPTY}
        accounts={[{ id: 'ch1', type: 'youtube', name: 'Projeto Europa' }]}
        publishedAt="2026-12-08T12:00:00.000Z"
        live={[
          {
            postId: 'u1', personaId: null, provider: 'youtube', accountId: 'ch1', externalId: 'vid-1',
            publishedAt: '2026-12-08T12:00:00.000Z', views: 900, likes: 3, comments: 1, saves: null,
            fetchedAt: '2026-12-10T12:00:00.000Z', viewsPerDay: 450,
          },
          {
            postId: 'u1', personaId: null, provider: 'instagram', accountId: 'ig1', externalId: 'ig-1',
            publishedAt: '2026-12-08T12:00:00.000Z', views: null, likes: null, comments: null, saves: null,
            fetchedAt: null, viewsPerDay: null,
          },
        ]}
      />,
    );
    expect(screen.getByText('posts.metricsLive')).toBeInTheDocument();
    expect(screen.getByText('Projeto Europa')).toBeInTheDocument();
    expect(screen.getByText('900')).toBeInTheDocument();
    expect(screen.getByText(/posts\.metricsLiveRead/)).toHaveTextContent('Dec 10, 2026');
    expect(screen.getByText('posts.metricsLivePerDay')).toBeInTheDocument();
    expect(screen.getByText('posts.metricsLiveUnread')).toBeInTheDocument();
  });

  it('shows no live block when nothing was read', () => {
    render(<PostMetricsSection windows={EMPTY} accounts={[]} publishedAt="2026-12-08T12:00:00.000Z" />);
    expect(screen.queryByText('posts.metricsLive')).toBeNull();
  });

  const LIVE = {
    postId: 'u1', personaId: null, provider: 'youtube' as const, accountId: 'ch1', externalId: 'vid-1',
    publishedAt: '2026-12-08T12:00:00.000Z', views: 900, likes: 3, comments: 1, saves: null,
    fetchedAt: '2026-12-10T12:00:00.000Z', viewsPerDay: 450,
  };

  it('says when a single account was read and how fast it grows', () => {
    render(<PostMetricsSection windows={EMPTY} accounts={[]} publishedAt="2026-12-08T12:00:00.000Z" live={[LIVE]} />);
    expect(screen.getByText('posts.metricsLive')).toBeInTheDocument();
    expect(screen.getByText(/posts\.metricsLiveRead/)).toBeInTheDocument();
    expect(screen.getByText(/posts\.metricsLivePerDay/)).toBeInTheDocument();
  });

  it('still says a single account was not read yet', () => {
    render(<PostMetricsSection windows={EMPTY} accounts={[]} live={[{ ...LIVE, views: null, fetchedAt: null }]} />);
    expect(screen.getByText('posts.metricsLiveUnread')).toBeInTheDocument();
  });

  it('names the network when two accounts share one name', () => {
    render(
      <PostMetricsSection
        windows={EMPTY}
        accounts={[{ id: 'ch1', type: 'youtube', name: '@luna' }, { id: 'ig1', type: 'instagram', name: '@luna' }]}
        live={[LIVE, { ...LIVE, provider: 'instagram', accountId: 'ig1', externalId: 'ig-1' }]}
      />,
    );
    expect(screen.getByText('@luna, YouTube')).toBeInTheDocument();
    expect(screen.getByText('@luna, Instagram')).toBeInTheDocument();
  });
});
