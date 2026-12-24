import '@testing-library/jest-dom/vitest';

const __nav = vi.hoisted(() => ({ search: new URLSearchParams(), replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => __nav.search,
  usePathname: () => '/test',
  useRouter: () => ({ replace: __nav.replace, push: __nav.push }),
}));
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, within } from '@testing-library/react';
import type { ReactNode } from 'react';

const captured = vi.hoisted(() => ({
  recording: false,
  breakdown: null as null | { layout?: string; margin?: { left: number; right: number; top: number; bottom: number } },
  grid: null as null | { horizontal?: boolean },
  xAxis: null as null | { type?: string; tickLine?: boolean; axisLine?: boolean },
  yAxis: null as null | { type?: string; dataKey?: string; width?: number; tickLine?: boolean; axisLine?: boolean },
  bar: null as null | {
    dataKey?: string;
    fill?: string;
    radius?: number[];
    isAnimationActive?: boolean;
    label?: { position?: string; fill?: string; fontSize?: number; formatter?: (value: unknown) => string };
  },
  tooltip: null as null | { cursor?: { fill?: string; fillOpacity?: number } },
  tooltipContent: null as null | { formatter?: (value: unknown, name: unknown) => string },
  ends: [] as string[],
}));

const END_SAMPLES: unknown[] = [9, Number.NaN, Number.POSITIVE_INFINITY, '9', '1.5', '', 'nope', null, true];

vi.mock('recharts', () => ({
  Area: () => null,
  AreaChart: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ComposedChart: ({ children }: { children?: ReactNode }) => {
    captured.recording = false;
    return <div>{children}</div>;
  },
  Line: () => null,
  ReferenceLine: () => null,
  Scatter: () => null,
  ScatterChart: ({ children }: { children?: ReactNode }) => {
    captured.recording = false;
    return <div>{children}</div>;
  },
  ZAxis: () => null,
  CartesianGrid: (props: { horizontal?: boolean }) => {
    if (captured.recording) captured.grid = props;
    return null;
  },
  XAxis: (props: { type?: string; tickLine?: boolean; axisLine?: boolean }) => {
    if (captured.recording) captured.xAxis = props;
    return null;
  },
  YAxis: (props: { type?: string; dataKey?: string; width?: number; tickLine?: boolean; axisLine?: boolean }) => {
    if (captured.recording) captured.yAxis = props;
    return null;
  },
  Bar: (props: NonNullable<typeof captured.bar>) => {
    if (!captured.recording) return null;
    captured.bar = props;
    const format = props.label?.formatter;
    captured.ends = typeof format === 'function' ? END_SAMPLES.map((value) => format(value)) : [];
    return null;
  },
  BarChart: (props: { layout?: string; margin?: { left: number; right: number; top: number; bottom: number }; children?: ReactNode }) => {
    captured.recording = props.layout === 'vertical' && props.margin?.right === 64;
    if (captured.recording) captured.breakdown = props;
    return <div data-testid={captured.recording ? 'breakdown-chart' : 'other-chart'}>{props.children}</div>;
  },
}));

vi.mock('@/components/ui/chart', () => ({
  ChartContainer: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  ChartTooltip: (props: { cursor?: { fill?: string; fillOpacity?: number }; content?: ReactNode }) => {
    if (captured.recording) captured.tooltip = props;
    return <>{props.content}</>;
  },
  ChartTooltipContent: (props: { formatter?: (value: unknown, name: unknown) => string }) => {
    if (captured.recording) captured.tooltipContent = props;
    return <span data-testid="breakdown-tooltip" />;
  },
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: 'en',
    setLocale: vi.fn(),
  }),
}));

vi.mock('@/lib/ui', () => ({
  INPUT_CLASS: '',
  AlertIcon: () => null,
  ChartIcon: () => null,
  SpinnerIcon: () => null,
}));

import { MetricsCharts } from '../metrics-charts';
import type { MetricsRowView } from '@/lib/metrics/metrics-query';

beforeEach(() => {
  captured.recording = false;
  captured.breakdown = null;
  captured.grid = null;
  captured.xAxis = null;
  captured.yAxis = null;
  captured.bar = null;
  captured.tooltip = null;
  captured.tooltipContent = null;
  captured.ends = [];
});

function row(): MetricsRowView {
  return {
    postId: 'post-1', personaId: null, provider: 'youtube', accountId: 'UC1', externalId: 'v1',
    publishedAt: '2026-10-21T12:00:00Z', views: 9, likes: 1, comments: 0, saves: 0, collectedAt: '2026-10-21T12:00:00Z',
    analyticsViews: null, engagedViews: null, stayedToWatchPct: null, averageViewDurationSeconds: null,
    averageViewPercentage: null, contentType: null, analyticsStatus: null, provisional: false, ageHours: null,
  };
}

describe('breakdown bars', () => {
  it('draws a horizontal bar and formats every end-label shape', () => {
    render(
      <MetricsCharts
        rows={[row()]}
        isLoading={false}
        isError={false}
        truncated={false}
        personaLabel={() => 'metrics.noPersona'}
        rowTitle={(item) => item.externalId}
        onSelectRow={vi.fn()}
      />,
    );

    const card = within(screenOfBreakdown());
    expect(card.getByTestId('breakdown-chart')).toBeInTheDocument();
    expect(captured.breakdown?.layout).toBe('vertical');
    expect(captured.breakdown?.margin).toEqual({ left: 0, right: 64, top: 4, bottom: 0 });
    expect(captured.grid?.horizontal).toBe(false);
    expect(captured.xAxis).toMatchObject({ type: 'number', tickLine: false, axisLine: false });
    expect(captured.yAxis).toMatchObject({ type: 'category', dataKey: 'label', width: 112, tickLine: false, axisLine: false });
    expect(captured.bar).toMatchObject({
      dataKey: 'value',
      fill: 'var(--color-value)',
      radius: [0, 4, 4, 0],
      isAnimationActive: false,
      label: { position: 'right', fill: 'var(--ink)', fontSize: 12 },
    });
    expect(captured.tooltip?.cursor).toEqual({ fill: 'var(--color-value)', fillOpacity: 0.12 });
    expect(captured.tooltipContent?.formatter?.(1500, 'nope')).toBe('nope: 1,500');
    expect(captured.ends).toEqual(['9', '', '', '9', '1.5', '', '', '', '']);
  });
});

function screenOfBreakdown(): HTMLElement {
  const chart = document.querySelector('[data-testid="breakdown-chart"]');
  if (chart === null || chart.parentElement === null) throw new Error('breakdown chart was not drawn');
  const region = chart.closest('[aria-label="metrics.chartsBreakdownTitle"]');
  if (region === null) throw new Error('breakdown region was not drawn');
  return region as HTMLElement;
}
