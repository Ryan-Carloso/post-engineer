import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, unknown>) => (vars === undefined ? key : `${key} ${JSON.stringify(vars)}`),
    locale: 'en',
    setLocale: vi.fn(),
  }),
}));

import { LiveCountList } from '../live-count-list';
import { PROVIDER_LABELS } from '@/lib/account-options';
import type { LiveCountView } from '@/lib/metrics/metrics-query';

function live(overrides: Partial<LiveCountView> = {}): LiveCountView {
  return {
    postId: 'p1', personaId: null, provider: 'youtube', accountId: 'UC1', externalId: 'v1',
    publishedAt: '2026-12-01T12:00:00.000Z', views: 300, likes: 3, comments: 1, saves: null,
    fetchedAt: '2026-12-04T12:00:00.000Z', viewsPerDay: 100,
    ...overrides,
  };
}

function renderCard(rows: LiveCountView[]): void {
  render(
    <LiveCountList
      limit={10}
      live={rows}
      label={(entry) => `${PROVIDER_LABELS[entry.provider]} · ${entry.accountId === 'UC1' ? 'Chan One' : entry.accountId}`}
      formatNumber={(value) => String(value)}
      formatDate={(iso) => iso.slice(0, 10)}
      unreadLabel="metrics.liveUnread"
      readLabel={(date) => `metrics.liveRead {"date":"${date}"}`}
      perDayLabel={(count) => `metrics.livePerDay {"count":"${count}"}`}
      missingViewsLabel="metrics.notReported"
    />,
  );
}

describe('LiveCountList', () => {
  it('lists live counts highest first with views per day and the read time', () => {
    renderCard([
      live({ postId: 'low', externalId: 'v2', views: 20, viewsPerDay: null, fetchedAt: null, provider: 'instagram', accountId: 'ig1' }),
      live(),
    ]);
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('YouTube · Chan One');
    expect(items[0]).toHaveTextContent('300');
    expect(items[0]).toHaveTextContent('metrics.livePerDay {"count":"100"}');
    expect(items[0]).toHaveTextContent('metrics.liveRead {"date":"2026-12-04"}');
    expect(items[1]).toHaveTextContent('metrics.liveUnread');
    expect(items[1]).not.toHaveTextContent('metrics.livePerDay');
  });

  it('shows a missing count as not reported and caps the list at ten', () => {
    renderCard(Array.from({ length: 12 }, (_, index) => live({ postId: `p${index}`, views: index === 0 ? null : index })));
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(10);
    expect(screen.queryByText('metrics.notReported')).toBeNull();
  });

  it('renders nothing without live counts', () => {
    const { container } = render(
      <LiveCountList live={[]} label={() => ''} formatNumber={String} formatDate={String} unreadLabel="" readLabel={String} perDayLabel={String} missingViewsLabel="" />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
