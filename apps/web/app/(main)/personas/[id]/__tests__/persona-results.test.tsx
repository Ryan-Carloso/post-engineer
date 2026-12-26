import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { MetricsRowView } from '@/lib/metrics/metrics-query';

const queries = vi.hoisted(() => ({
  metrics: { isLoading: false, isError: false, data: undefined as unknown },
  recent: { isLoading: false, isError: false, data: undefined as unknown },
}));

vi.mock('@/lib/metrics/metrics-dashboard', async (original) => ({
  ...(await original<typeof import('@/lib/metrics/metrics-dashboard')>()),
  useMetricsQuery: () => queries.metrics,
}));
vi.mock('@/lib/metrics/last-24h-query', () => ({ useLast24hQuery: () => queries.recent }));
vi.mock('@/lib/schedule-range', () => ({
  useScheduleRangeQuery: () => ({ data: { slots: [{ id: 'post-1', title: 'Volcano' }], truncated: false } }),
}));

import { I18nProvider } from '@/lib/i18n/provider';
import { PersonaResults } from '../persona-results';

function row(postId: string, views: number | null, overrides: Partial<MetricsRowView> = {}): MetricsRowView {
  return {
    postId, personaId: 'p-1', provider: 'youtube', accountId: 'UC1', externalId: postId,
    publishedAt: '2026-10-18T12:00:00Z', views, likes: 1, comments: 1, saves: null, collectedAt: '2026-10-21T12:00:00Z',
    analyticsViews: null, engagedViews: null, stayedToWatchPct: null, averageViewDurationSeconds: null,
    averageViewPercentage: null, contentType: null, analyticsStatus: null, provisional: false, ageHours: null,
    ...overrides,
  };
}

const show = () => render(<I18nProvider><PersonaResults personaId="p-1" /></I18nProvider>);

beforeEach(() => {
  queries.metrics = { isLoading: false, isError: false, data: { success: true, rows: [] } };
  queries.recent = { isLoading: false, isError: false, data: { success: true, rows: [], totals: { views: null, engagement: null } } };
});

describe('PersonaResults', () => {
  it('renders nothing before there is anything to show', () => {
    const { container } = show();
    expect(container).toBeEmptyDOMElement();
  });

  it('adds up the measured posts and lists the best five, best first', () => {
    queries.metrics.data = { success: true, rows: [row('post-2', 50), row('post-1', 200), ...[1, 2, 3, 4].map((views) => row(`low-${views}`, views))] };
    show();
    expect(screen.getByTestId('persona-results')).toHaveTextContent('260');
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(5);
    expect(within(items[0]).getByRole('link')).toHaveAttribute('href', '/posts/post-1');
    expect(items[0]).toHaveTextContent('Volcano');
    expect(items[1]).toHaveTextContent('YouTube, 18 de out.');
  });

  it('shows the last day once YouTube reports it', () => {
    queries.recent.data = { success: true, rows: [{}], totals: { views: 77, engagement: 3 } };
    show();
    expect(screen.getByTestId('persona-results')).toHaveTextContent('77');
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('says when the numbers could not be read', () => {
    queries.metrics.data = { success: false, error: 'x' };
    show();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});
