import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ComponentProps } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/provider';
import { metricsStrings } from '@/lib/i18n/metrics-i18n';
import type { Last24hResponse, Last24hRowView } from '@/lib/metrics/metrics-query';
import { Last24hView } from '../last-24h-view';

vi.mock('@/components/provider-icon', () => ({
  ProviderIcon: ({ provider }: { provider: string }) => <span data-testid={`provider-${provider}`} />,
}));

const YOUNG_AT = '2026-12-07T12:00:00.000Z';
const OLD_AT = '2026-12-04T12:00:00.000Z';

function row(overrides: Partial<Last24hRowView> = {}): Last24hRowView {
  return {
    postId: 'post-old',
    personaId: '11111111-2222-4333-8444-555555555555',
    provider: 'youtube',
    accountId: 'UC1',
    externalId: 'old-video',
    publishedAt: OLD_AT,
    views: 5,
    likes: 1,
    comments: 0,
    saves: 0,
    baseline: 'reading',
    collectedAt: '2026-12-07T15:00:00.000Z',
    baselineCollectedAt: '2026-12-06T15:00:00.000Z',
    ...overrides,
  };
}

function response(overrides: Partial<Last24hResponse> = {}): Last24hResponse {
  const rows = overrides.rows ?? [
    row({
      postId: 'post-young',
      externalId: 'young-video',
      publishedAt: YOUNG_AT,
      views: 42,
      likes: 3,
      comments: 1,
      saves: 0,
      baseline: 'lifetime',
      baselineCollectedAt: null,
    }),
    row(),
  ];
  return {
    success: true,
    totals: { views: 0, engagement: 0, videos: 0, measurements: 0 },
    skipped: { noBaseline: 0, stale: 0 },
    counterResets: 0,
    truncated: false,
    asOf: '2026-12-07T15:00:00.000Z',
    ...overrides,
    rows,
  };
}

function renderView(locale: 'en' | 'pt', props: Partial<ComponentProps<typeof Last24hView>> = {}): void {
  window.localStorage.setItem('social-hub-locale', locale);
  render(
    <I18nProvider>
      <Last24hView
        isLoading={false}
        failed={false}
        data={response()}
        filtered={false}
        onRetry={vi.fn()}
        retrying={false}
        personaLabel={() => 'Alpha'}
        accountLabel={() => 'Canal Um'}
        formatNumber={(value) => value.toLocaleString(locale === 'pt' ? 'pt-BR' : 'en-US')}
        formatDate={(iso) => iso}
        formatDateTime={(iso) => iso}
        {...props}
      />
    </I18nProvider>,
  );
}

function itemContaining(text: string): HTMLElement {
  const item = screen.getAllByRole('listitem').find((candidate) => candidate.textContent?.includes(text));
  if (item === undefined) throw new Error(`no row contains ${text}`);
  return item;
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('Last24hView', () => {
  it('shows the current total for a video published 3 hours ago and only the gain for one published 3 days ago', async () => {
    renderView('en');
    await screen.findByText('Total so far');
    const youngItem = itemContaining(`YouTube · ${YOUNG_AT}`);
    const oldItem = itemContaining(`YouTube · ${OLD_AT}`);
    expect(youngItem).toHaveTextContent('42');
    expect(youngItem).toHaveTextContent('Total so far');
    expect(youngItem).not.toHaveTextContent('Last ~24h gain');
    expect(oldItem).toHaveTextContent('5');
    expect(oldItem).toHaveTextContent('Last ~24h gain');
    expect(oldItem).not.toHaveTextContent('42');
    expect(oldItem).not.toHaveTextContent('Total so far');
    expect(screen.getByText('Unique videos').parentElement).toHaveTextContent('2');
    expect(screen.getByText('Measurements').parentElement).toHaveTextContent('2');
    expect(screen.getByText('Total views').parentElement).toHaveTextContent('47');
    expect(screen.getByText('Total engagement').parentElement).toHaveTextContent('5');
  });

  it('counts one video measured on two networks as one video and two measurements', async () => {
    renderView('en', {
      data: response({
        rows: [
          row({ postId: 'shared', externalId: 'yt', views: 8, likes: 1, comments: 0, saves: 0 }),
          row({
            postId: 'shared',
            provider: 'instagram',
            accountId: 'ig1',
            externalId: 'ig',
            views: 3,
            likes: 0,
            comments: 0,
            saves: 1,
          }),
        ],
      }),
    });
    expect((await screen.findByText('Unique videos')).parentElement).toHaveTextContent('1');
    expect(screen.getByText('Measurements').parentElement).toHaveTextContent('2');
    expect(screen.getByText('Distinct videos')).toBeInTheDocument();
    expect(screen.getByText('One per video per network')).toBeInTheDocument();
    expect(screen.getByText('Total views').parentElement).toHaveTextContent('11');
  });

  it('labels the counters and the two baselines in Portuguese', async () => {
    renderView('pt');
    expect(await screen.findByText('Vídeos únicos')).toBeInTheDocument();
    expect(screen.getByText('Vídeos distintos')).toBeInTheDocument();
    expect(screen.getByText('Medições')).toBeInTheDocument();
    expect(screen.getByText('Uma por vídeo por rede')).toBeInTheDocument();
    expect(screen.getByText('Total até agora')).toBeInTheDocument();
    expect(screen.getByText('Ganho das últimas ~24h')).toBeInTheDocument();
    expect(itemContaining(YOUNG_AT)).toHaveTextContent('42');
    expect(itemContaining(OLD_AT)).toHaveTextContent('5');
  });

  it('labels the last 24 hours apart from the first-life windows in both locales', () => {
    expect(metricsStrings.en.metrics.last24h).toBe('Last 24 hours');
    expect(metricsStrings.pt.metrics.last24h).toBe('Últimas 24 horas');
    expect(metricsStrings.en.metrics.windowFirst24h).toBe('First 24h');
    expect(metricsStrings.en.metrics.windowFirst7d).toBe('First 7d');
    expect(metricsStrings.en.metrics.windowFirst28d).toBe('First 28d');
    expect(metricsStrings.pt.metrics.windowFirst24h).toBe('Primeiras 24h');
    expect(metricsStrings.pt.metrics.windowFirst7d).toBe('Primeiros 7d');
    expect(metricsStrings.pt.metrics.windowFirst28d).toBe('Primeiros 28d');
  });

  it('shows a spinner while loading and no zero totals', () => {
    renderView('en', { isLoading: true, data: null });
    expect(document.querySelector('.animate-spin')).not.toBeNull();
    expect(screen.queryByText('Unique videos')).toBeNull();
    expect(screen.queryByText('0')).toBeNull();
    expect(screen.queryByText('n/a')).toBeNull();
  });

  it('shows the load error and retries without painting zeros', () => {
    const onRetry = vi.fn();
    renderView('en', { failed: true, data: null, onRetry });
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the metrics. Try again in a moment.');
    expect(screen.queryByText('0')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows the empty state when no readings exist yet', async () => {
    renderView('en', { data: response({ rows: [], asOf: null }) });
    expect(await screen.findByText('No readings yet. The last 24 hours fill in after the daily snapshot.')).toBeInTheDocument();
    expect(screen.queryByText('Unique videos')).toBeNull();
    expect(screen.queryByText('0')).toBeNull();
  });

  it('shows the filtered empty state without a zero total', async () => {
    renderView('en', { filtered: true, data: response({ rows: [], asOf: null }) });
    expect(await screen.findByText('No videos match these filters.')).toBeInTheDocument();
    expect(screen.queryByText('Unique videos')).toBeNull();
    expect(screen.queryByText('0')).toBeNull();
  });

  it('explains videos left out when none of the gains can be computed', async () => {
    renderView('pt', {
      data: response({ rows: [], asOf: null, skipped: { noBaseline: 2, stale: 1 } }),
    });
    expect(await screen.findByText(/Ficaram de fora deste ganho: 3/)).toBeInTheDocument();
    expect(screen.queryByText('Vídeos únicos')).toBeNull();
    expect(screen.queryByText('0')).toBeNull();
  });

  it('says the list is truncated and still shows only the returned gains', async () => {
    renderView('en', { data: response({ truncated: true }) });
    expect(await screen.findByText(/Partial list: the read hit its limit/)).toBeInTheDocument();
    expect(itemContaining(YOUNG_AT)).toHaveTextContent('42');
  });

  it('leaves an unreported counter blank and shows a known zero from a clamped delta', async () => {
    renderView('en', {
      data: response({
        rows: [
          row({ postId: 'known-zero', externalId: 'zero', views: 0, likes: 0, comments: 0, saves: 0 }),
          row({ postId: 'unknown', externalId: 'missing', views: null, likes: null, comments: null, saves: null }),
        ],
        counterResets: 1,
        skipped: { noBaseline: 1, stale: 0 },
      }),
    });
    await screen.findByText('Total views');
    const items = screen.getAllByRole('listitem');
    const zeroItem = items.find((item) => item.textContent?.includes('Last ~24h gain') && item.textContent?.includes('0 likes'));
    const missingItem = items.find((item) => item.textContent?.includes('n/a'));
    expect(zeroItem).toBeDefined();
    expect(zeroItem).toHaveTextContent('0');
    expect(missingItem).toHaveTextContent('n/a');
    expect(missingItem).not.toHaveTextContent('0 likes');
    expect(screen.getByText('Total views').parentElement).toHaveTextContent('0');
    expect(screen.getByText('Total views').parentElement).not.toHaveTextContent('n/a');
    expect(screen.getByText(/did not report every number/)).toBeInTheDocument();
    expect(screen.getByText('Backward counters were clamped to zero (1).')).toBeInTheDocument();
    expect(screen.getByText(/Left out of this gain: 1/)).toBeInTheDocument();
  });

  it('keeps a total blank when no row reported that number', async () => {
    renderView('en', {
      data: response({ rows: [row({ views: null, likes: null, comments: null, saves: null })] }),
    });
    expect((await screen.findByText('Total views')).parentElement).toHaveTextContent('n/a');
    expect(screen.getByText('Total views').parentElement).not.toHaveTextContent('0');
    expect(screen.getByText(/did not report every number/)).toBeInTheDocument();
  });
});
