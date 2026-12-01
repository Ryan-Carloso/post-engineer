import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

const captured = vi.hoisted(() => ({
  config: null as null | Record<string, { label?: string; color?: string }>,
  chart: null as null | {
    data?: Array<Record<string, unknown>>;
    layout?: string;
    stackOffset?: string;
    barCategoryGap?: number;
    margin?: { top: number; right: number; bottom: number; left: number };
  },
  xAxis: null as null | { type?: string; hide?: boolean; domain?: number[] },
  yAxis: null as null | { type?: string; dataKey?: string; hide?: boolean },
  bars: [] as Array<{ dataKey?: string; stackId?: string; fill?: string; barSize?: number; isAnimationActive?: boolean }>,
}));

vi.mock('@/components/ui/chart', () => ({
  ChartContainer: ({ config, children }: { config: Record<string, { label?: string; color?: string }>; children?: ReactNode }) => {
    captured.config = config;
    return <div data-testid="chart-container">{children}</div>;
  },
  BarChart: (props: NonNullable<typeof captured.chart> & { children?: ReactNode }) => {
    captured.chart = props;
    return <div data-testid="bar-chart">{props.children}</div>;
  },
  XAxis: (props: NonNullable<typeof captured.xAxis>) => {
    captured.xAxis = props;
    return null;
  },
  YAxis: (props: NonNullable<typeof captured.yAxis>) => {
    captured.yAxis = props;
    return null;
  },
  Bar: (props: (typeof captured.bars)[number]) => {
    captured.bars.push(props);
    return <span data-testid={`bar-${props.dataKey ?? 'none'}`} />;
  },
}));

vi.mock('@/components/provider-icon', () => ({
  ProviderIcon: () => <span data-testid="provider-icon" />,
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, unknown>) => (vars === undefined ? key : `${key} ${JSON.stringify(vars)}`),
    locale: 'en',
    setLocale: vi.fn(),
  }),
}));

import { MetricsCoverageCard } from '../metrics-coverage-card';
import type { CoverageItem, CoverageNetworkTotal } from '@/lib/metrics/metrics-query';

const SEGMENTS = ['collected', 'waiting', 'missed', 'noTarget', 'publishFailed'] as const;
const SEGMENT_COLORS = ['var(--chart-3)', 'var(--chart-2)', 'var(--chart-5)', 'var(--chart-1)', 'var(--chart-4)'];
const SEGMENT_LABELS = [
  'metrics.coverageSegmentCollected',
  'metrics.coverageSegmentWaiting',
  'metrics.coverageSegmentMissed',
  'metrics.coverageSegmentNoTarget',
  'metrics.coverageSegmentPublishFailed',
];

function item(): CoverageItem {
  return {
    postId: 'post-9', personaId: 'persona-a', provider: 'youtube', accountId: 'UC1', externalId: 'v9',
    reason: 'retrying',
    publishedAt: '2026-10-21T12:00:00.000Z',
    windowOpensAt: '2026-10-22T12:00:00.000Z', windowClosesAt: '2026-10-23T12:00:00.000Z',
  };
}

function network(): CoverageNetworkTotal {
  return { provider: 'youtube', collected: 8, waiting: 1, missed: 1, noTarget: 0, publishFailed: 0 };
}

function renderCard(networks: CoverageNetworkTotal[], items: CoverageItem[], truncated: boolean): void {
  captured.config = null;
  captured.chart = null;
  captured.xAxis = null;
  captured.yAxis = null;
  captured.bars = [];
  render(
    <MetricsCoverageCard
      items={items}
      networks={networks}
      truncated={truncated}
      window="7d"
      personaLabel={() => 'Persona A'}
      accountLabel={(id) => id}
      formatDateTime={(iso) => iso}
    />,
  );
}

describe('MetricsCoverageCard bars', () => {
  it('pins the stacked bar, the legend, and the truncated caption', () => {
    renderCard([network()], [item()], true);

    expect(screen.getByRole('list', { name: 'metrics.coverageChartLabel' })).toBeInTheDocument();
    expect(screen.getByText('YouTube')).toBeInTheDocument();
    expect(screen.getByText('metrics.coverageCollectedShare {"pct":80,"count":10}')).toBeInTheDocument();
    expect(screen.getAllByText('metrics.truncated {"limit":500}')).toHaveLength(2);
    expect(screen.queryByText('metrics.coverageListEmpty')).toBeNull();
    expect(screen.queryByText('metrics.coverageChartEmpty')).toBeNull();

    expect(captured.chart).toMatchObject({
      layout: 'vertical',
      stackOffset: 'expand',
      barCategoryGap: 0,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    expect(captured.chart?.data).toHaveLength(1);
    expect(captured.chart?.data?.[0]?.provider).toBe('youtube');
    expect(captured.xAxis).toMatchObject({ type: 'number', hide: true, domain: [0, 1] });
    expect(captured.yAxis).toMatchObject({ type: 'category', dataKey: 'provider', hide: true });
    expect(captured.bars.map((bar) => bar.dataKey)).toEqual([...SEGMENTS]);
    for (const [index, segment] of SEGMENTS.entries()) {
      expect(captured.bars[index]).toMatchObject({
        dataKey: segment,
        stackId: 'coverage',
        fill: `var(--color-${segment})`,
        barSize: 12,
        isAnimationActive: false,
      });
      expect(captured.config?.[segment]).toEqual({ label: SEGMENT_LABELS[index], color: SEGMENT_COLORS[index] });
      expect(screen.getByText(SEGMENT_LABELS[index] ?? '')).toBeInTheDocument();
    }
    const swatches = document.querySelectorAll('span[aria-hidden="true"]');
    expect(Array.from(swatches).map((swatch) => (swatch as HTMLElement).style.backgroundColor)).toEqual(SEGMENT_COLORS);
  });

  it('shows the empty chart and the empty list when nothing was counted', () => {
    renderCard([], [], false);
    expect(screen.getByText('metrics.coverageChartEmpty')).toBeInTheDocument();
    expect(screen.getByText('metrics.coverageListEmpty')).toBeInTheDocument();
    expect(screen.queryByText(/metrics\.truncated/)).toBeNull();
    expect(screen.queryByTestId('bar-chart')).toBeNull();
  });
});
