import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('recharts', async () => {
  const { Children, cloneElement, isValidElement } = await vi.importActual<typeof import('react')>('react');
  function DatumButtons({ data, onClick }: { data?: Array<Record<string, unknown>>; onClick?: (data: unknown, index: number) => void }): ReactNode {
    return (
      <div>
        {(data ?? []).map((datum, index) => (
          <button
            key={index}
            type="button"
            onClick={() => onClick?.(datum, index)}
          >
            {String(datum.label ?? datum.day ?? index)} {String(datum.value ?? datum.count)}
          </button>
        ))}
      </div>
    );
  }
  const nullComponent = (): null => null;
  return {
    Area: nullComponent,
    AreaChart: ({ data, children }: { data?: Array<Record<string, unknown>>; children?: ReactNode }) => (
      <div data-testid="area-chart"><DatumButtons data={data} />{children}</div>
    ),
    Bar: ({ chartData, onClick, label, dataKey, fill, radius, xAxisId, isAnimationActive: barAnimation, className: barClassName }: {
      chartData?: Array<Record<string, unknown>>;
      onClick?: (data: unknown, index: number) => void;
      label?: { position?: string; fill?: string; fontSize?: number; formatter?: (value: unknown) => string };
      dataKey?: string;
      fill?: string;
      radius?: number[];
      xAxisId?: string;
      isAnimationActive?: boolean;
      className?: string;
    }) => (
      <>
        <span
          data-testid="bar-props"
          data-datakey={dataKey ?? ''}
          data-fill={fill ?? ''}
          data-radius={radius === undefined ? '' : JSON.stringify(radius)}
          data-xaxis-id={xAxisId ?? ''}
          data-animation={barAnimation === undefined ? '' : String(barAnimation)}
          data-classname={barClassName ?? ''}
          data-label={label === undefined ? '' : JSON.stringify({ position: label.position, fill: label.fill, fontSize: label.fontSize })}
        />
        <DatumButtons data={chartData} onClick={onClick} />
        {label?.formatter !== undefined ? (
          <>
            <ul data-testid="bar-end-labels" data-position={label.position ?? ''}>
              {(chartData ?? []).map((datum, index) => (
                <li key={index}>{label.formatter?.(datum.value)}</li>
              ))}
            </ul>
            <span data-testid="bar-label-probe">
              {[label.formatter(''), label.formatter('12'), label.formatter('abc'), label.formatter(null), label.formatter(undefined), label.formatter(Number.NaN)].join('|')}
            </span>
          </>
        ) : null}
      </>
    ),
    BarChart: ({ data, children }: { data?: Array<Record<string, unknown>>; children?: ReactNode }) => (
      <div data-testid="bar-chart">
        {Children.map(children, (child) => (isValidElement(child) ? cloneElement(child, { chartData: data } as Record<string, unknown>) : child))}
      </div>
    ),
    CartesianGrid: ({ horizontal, vertical }: { horizontal?: boolean; vertical?: boolean }) => (
      <span data-testid="grid-props" data-horizontal={horizontal === undefined ? '' : String(horizontal)} data-vertical={vertical === undefined ? '' : String(vertical)} />
    ),
    ComposedChart: ({ data, layout, margin, children }: { data?: Array<Record<string, unknown>>; layout?: string; margin?: Record<string, number>; children?: ReactNode }) => (
      <div data-testid="composed-chart" data-layout={layout ?? ''} data-margin={margin === undefined ? '' : JSON.stringify(margin)}>
        {Children.map(children, (child) => (isValidElement(child) ? cloneElement(child, { chartData: data } as Record<string, unknown>) : child))}
      </div>
    ),
    Line: ({ dataKey, stroke, strokeWidth, type, xAxisId, dot, isAnimationActive: lineAnimation }: {
      dataKey?: string; stroke?: string; strokeWidth?: number; type?: string; xAxisId?: string;
      dot?: { r?: number }; isAnimationActive?: boolean;
    }) => (
      <span
        data-testid="line-props"
        data-datakey={dataKey ?? ''}
        data-stroke={stroke ?? ''}
        data-strokewidth={strokeWidth === undefined ? '' : String(strokeWidth)}
        data-type={type ?? ''}
        data-xaxis-id={xAxisId ?? ''}
        data-animation={lineAnimation === undefined ? '' : String(lineAnimation)}
        data-dot={dot === undefined ? '' : JSON.stringify(dot)}
      />
    ),
    ReferenceLine: ({ x, y, xAxisId, stroke, strokeDasharray, label }: {
      x?: number; y?: number; xAxisId?: string; stroke?: string; strokeDasharray?: string;
      label?: { value?: string; position?: string; fill?: string; fontSize?: number };
    }) => (
      <span
        data-testid="reference-line"
        data-x={x === undefined ? 'none' : x}
        data-y={y === undefined ? 'none' : y}
        data-xaxis-id={xAxisId ?? ''}
        data-stroke={stroke ?? ''}
        data-dash={strokeDasharray ?? ''}
        data-label={label === undefined ? '' : JSON.stringify(label)}
      />
    ),
    Scatter: ({ data, onClick, name, fill, fillOpacity, stroke, strokeWidth, shape, isAnimationActive: scatterAnimation, className: scatterClassName }: {
      data?: Array<Record<string, unknown>>; onClick?: (data: unknown, index: number) => void;
      name?: string; fill?: string; fillOpacity?: number; stroke?: string; strokeWidth?: number;
      shape?: string; isAnimationActive?: boolean; className?: string;
    }) => (
      <div
        data-testid="scatter-series"
        data-name={name ?? ''}
        data-fill={fill ?? ''}
        data-fillopacity={fillOpacity === undefined ? '' : String(fillOpacity)}
        data-stroke={stroke ?? ''}
        data-strokewidth={strokeWidth === undefined ? '' : String(strokeWidth)}
        data-shape={shape ?? ''}
        data-animation={scatterAnimation === undefined ? '' : String(scatterAnimation)}
        data-classname={scatterClassName ?? ''}
      >
        {(data ?? []).map((datum, index) => (
          <button
            key={index}
            type="button"
            onClick={() => onClick?.(datum, index)}
          >
            {String(datum.views)} {String(datum.engagementRate)}
          </button>
        ))}
      </div>
    ),
    ScatterChart: ({ margin, children }: { margin?: Record<string, number>; children?: ReactNode }) => (
      <div data-testid="scatter-chart" data-margin={margin === undefined ? '' : JSON.stringify(margin)}>{children}</div>
    ),
    ResponsiveContainer: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    ZAxis: ({ type, dataKey, range }: { type?: string; dataKey?: string; range?: number[] }) => (
      <span data-testid="z-axis" data-type={type ?? ''} data-datakey={dataKey ?? ''} data-range={range === undefined ? '' : JSON.stringify(range)} />
    ),
    Tooltip: nullComponent,
    XAxis: ({ dataKey, scale, domain, tickFormatter, xAxisId, type, orientation, tickLine, axisLine, label }: {
      dataKey?: string; scale?: string; domain?: unknown; tickFormatter?: (value: never) => ReactNode;
      xAxisId?: string; type?: string; orientation?: string; tickLine?: boolean; axisLine?: boolean;
      label?: Record<string, unknown>;
    }) => (
      <span
        data-testid="x-tick"
        data-scale={scale ?? ''}
        data-domain={domain === undefined ? '' : JSON.stringify(domain)}
        data-xaxis-id={xAxisId ?? ''}
        data-type={type ?? ''}
        data-orientation={orientation ?? ''}
        data-tickline={tickLine === undefined ? '' : String(tickLine)}
        data-axisline={axisLine === undefined ? '' : String(axisLine)}
        data-label={label === undefined ? '' : JSON.stringify(label)}
      >{tickFormatter?.(dataKey === 'day' ? ('2026-10-21' as never) : (1500 as never))}</span>
    ),
    YAxis: ({ dataKey, tickFormatter, width, type, tickLine, axisLine, label }: {
      dataKey?: string; tickFormatter?: (value: never) => ReactNode; width?: number; type?: string;
      tickLine?: boolean; axisLine?: boolean; label?: Record<string, unknown>;
    }) => {
      if (tickFormatter === undefined) return null;
      const attrs = {
        'data-width': width === undefined ? '' : String(width),
        'data-type': type ?? '',
        'data-tickline': tickLine === undefined ? '' : String(tickLine),
        'data-axisline': axisLine === undefined ? '' : String(axisLine),
        'data-label': label === undefined ? '' : JSON.stringify(label),
      };
      if (dataKey === 'label') {
        return (
          <>
            <span data-testid="y-tick" {...attrs}>
              {tickFormatter('a'.repeat(25) as never)}|{tickFormatter('a'.repeat(21) as never)}|{tickFormatter('a'.repeat(20) as never)}
            </span>
            {width === 168 ? (
              <span data-testid="y-label-truncation">
                {tickFormatter('a'.repeat(29) as never)}|{tickFormatter('a'.repeat(28) as never)}|{tickFormatter('a'.repeat(27) as never)}
              </span>
            ) : null}
          </>
        );
      }
      return <span data-testid="y-tick" {...attrs}>{tickFormatter(1500 as never)}</span>;
    },
  };
});

vi.mock('@/components/ui/chart', () => ({
  ChartContainer: ({ children, config, className }: { children?: ReactNode; config?: Record<string, unknown>; className?: string }) => (
    <div data-testid="chart-container" data-config={config === undefined ? '' : JSON.stringify(config)} data-classname={className ?? ''}>{children}</div>
  ),
  ChartTooltip: ({ content, cursor }: { content?: ReactNode; cursor?: Record<string, unknown> }) => (
    <>
      <span data-testid="chart-tooltip-cursor" data-cursor={cursor === undefined ? '' : JSON.stringify(cursor)} />
      {content}
    </>
  ),
  ChartTooltipContent: ({ formatter }: { formatter?: (value: unknown, name: unknown) => string }) => (
    <>
      <span data-testid="chart-tooltip">{formatter?.(1500, 'value')}</span>
      <span data-testid="chart-tooltip-cumulative">{formatter?.(66.7, 'cumulativePct')}</span>
      <span data-testid="chart-tooltip-count">{formatter?.(1500, 'count')}</span>
    </>
  ),
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: vi.fn(() => ({
    t: (key: string, vars?: Record<string, unknown>) => (vars === undefined ? key : `${key} ${JSON.stringify(vars)}`),
    locale: 'en',
    setLocale: vi.fn(),
  })),
}));

vi.mock('@/lib/ui', () => ({
  AlertIcon: () => <span data-testid="icon-alert" />,
  ChartIcon: () => <span data-testid="icon-chart" />,
  SpinnerIcon: () => <span data-testid="icon-spinner" />,
}));

import { MetricsCharts, MetricsViewToggle, heatmapCellKey, readMetricsView, rowElementId, withoutScatterDataKey, withoutViewsKey, withoutPublishDateKey, withoutMetricKey, writeMetricsView, type PublishFailuresCardData } from '../metrics-charts';
import { ScatterTooltip } from '../metrics-scatter-card';
import { MetricsParetoCard } from '../metrics-pareto-card';
import { useI18n } from '@/lib/i18n/provider';
import type { MetricsRowView } from '@/lib/metrics/metrics-query';

function setLocale(locale: 'en' | 'pt'): void {
  vi.mocked(useI18n).mockReturnValue({
    t: (key: string, vars?: Record<string, unknown>) => (vars === undefined ? key : `${key} ${JSON.stringify(vars)}`),
    locale,
    setLocale: vi.fn(),
  } as never);
}

beforeEach(() => {
  setLocale('en');
});

const DAY = new Date(Date.now() - 86400000).toISOString();

function row(overrides: Partial<MetricsRowView> = {}): MetricsRowView {
  return {
    postId: 'post-1', personaId: null, provider: 'youtube', accountId: 'UC1', externalId: 'v1',
    publishedAt: DAY, views: 100, likes: 10, comments: 3, saves: 1, collectedAt: '2026-10-21T12:00:00Z',
    analyticsViews: null, engagedViews: null, stayedToWatchPct: null, averageViewDurationSeconds: null,
    averageViewPercentage: null, contentType: null, analyticsStatus: null, provisional: false, ageHours: null,
    ...overrides,
  };
}

const EMPTY_PUBLISH_FAILURES: PublishFailuresCardData = {
  bars: [],
  total: 0,
  truncated: false,
  isLoading: false,
  isError: false,
  period: '28d',
  onPeriodChange: vi.fn(),
};

const BASE_PROPS = {
  isLoading: false,
  isError: false,
  truncated: false,
  personaLabel: (id: string | null): string => (id === null ? 'metrics.noPersona' : `Persona ${id}`),
  rowTitle: (item: MetricsRowView): string => item.externalId,
  onSelectRow: vi.fn(),
  publishFailures: EMPTY_PUBLISH_FAILURES,
  onRetry: vi.fn(),
};

function renderCharts(rows: MetricsRowView[], props: Partial<typeof BASE_PROPS> = {}): void {
  render(<MetricsCharts rows={rows} {...BASE_PROPS} {...props} />);
}

function activateTab(label: string): void {
  const trigger = screen.getByText(label);
  fireEvent.mouseDown(trigger);
  fireEvent.click(trigger);
}

function breakdownCard(): ReturnType<typeof within> {
  return within(screen.getByRole('region', { name: 'metrics.chartsBreakdownTitle' }));
}

function expectBreakdownBars(endLabels: string[]): void {
  const card = breakdownCard();
  expect(card.queryByTestId('pie-chart')).not.toBeInTheDocument();
  expect(card.getByTestId('bar-chart')).toBeInTheDocument();
  const ends = card.getByTestId('bar-end-labels');
  expect(ends).toHaveAttribute('data-position', 'right');
  expect(within(ends).getAllByRole('listitem').map((item) => item.textContent)).toEqual(endLabels);
}

describe('MetricsCharts', () => {
  it('shows the loading state in every card', () => {
    renderCharts([row()], {
      isLoading: true,
      publishFailures: { ...EMPTY_PUBLISH_FAILURES, isLoading: true },
    });
    expect(screen.getAllByText('metrics.chartsLoading')).toHaveLength(6);
    expect(screen.getAllByRole('status', { name: 'metrics.chartsLoading' })).toHaveLength(6);
    expect(screen.queryByTestId('area-chart')).not.toBeInTheDocument();
  });


  it('shows the error state in every card', () => {
    renderCharts([row()], {
      isError: true,
      publishFailures: { ...EMPTY_PUBLISH_FAILURES, isError: true },
    });
    expect(screen.getAllByText('metrics.loadError')).toHaveLength(6);
  });

  it('offers retry on the chart error states and calls onRetry', () => {
    const onRetry = vi.fn();
    renderCharts([row()], { isError: true, onRetry });
    const retryButtons = screen.getAllByTestId('metrics-charts-retry');
    expect(retryButtons).toHaveLength(3);
    fireEvent.click(retryButtons[0]);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows the empty state when nothing is plottable', () => {
    renderCharts([row({ views: null, likes: null, comments: null, saves: null })]);
    expect(screen.getAllByText('metrics.chartsEmpty')).toHaveLength(6);
  });

  it('plots the over-time totals and re-plots on metric toggle', () => {
    renderCharts([row({ views: 100, likes: 10, comments: 3, saves: 1 })]);
    const area = () => within(screen.getByTestId('area-chart'));
    expect(screen.getByTestId('area-chart')).toBeInTheDocument();
    expect(area().getByRole('button', { name: /100/ })).toBeInTheDocument();
    activateTab('metrics.chartsMetricEngagement');
    expect(area().getByRole('button', { name: /14/ })).toBeInTheDocument();
    activateTab('metrics.chartsMetricLikes');
    expect(area().getByRole('button', { name: /10/ })).toBeInTheDocument();
  });

  it('draws horizontal bars for one breakdown group, with the value at the end', () => {
    renderCharts([row({ provider: 'youtube', views: 10 })]);
    expectBreakdownBars(['10']);
    expect(breakdownCard().getByRole('button', { name: 'YouTube 10' })).toBeInTheDocument();
  });

  it('draws horizontal bars for five breakdown groups, sorted by value, with each total at the end', () => {
    renderCharts([
      row({ postId: 'a', provider: 'youtube', views: 10 }),
      row({ postId: 'b', provider: 'instagram', views: 30 }),
      row({ postId: 'c', provider: 'linkedin', views: 20 }),
      row({ postId: 'd', provider: 'bluesky', views: 40 }),
      row({ postId: 'e', provider: 'threads', views: 50 }),
    ]);
    expectBreakdownBars(['50', '40', '30', '20', '10']);
    const names = within(breakdownCard().getByTestId('bar-chart')).getAllByRole('button').map((button) => button.textContent);
    expect(names).toEqual(['Threads 50', 'Bluesky 40', 'Instagram 30', 'LinkedIn 20', 'YouTube 10']);
  });




  it('draws horizontal bars past five breakdown groups, sorted by value, with each total at the end', () => {
    renderCharts([
      row({ postId: 'a', provider: 'youtube', views: 10 }),
      row({ postId: 'b', provider: 'instagram', views: 30 }),
      row({ postId: 'c', provider: 'linkedin', views: 20 }),
      row({ postId: 'd', provider: 'bluesky', views: 40 }),
      row({ postId: 'e', provider: 'threads', views: 50 }),
      row({ postId: 'f', provider: 'facebook', views: 60 }),
    ]);
    expectBreakdownBars(['60', '50', '40', '30', '20', '10']);
    expect(screen.queryByTestId('pie-chart')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('bar-chart')).toHaveLength(2);
    expect(screen.getAllByText('1.5K')).toHaveLength(4);
    expect(screen.getAllByText('metrics.chartsMetricViews: 1,500')).toHaveLength(3);
  });

  it('groups by persona after the breakdown toggle', () => {
    renderCharts([
      row({ postId: 'a', personaId: 'p1', views: 10 }),
      row({ postId: 'b', personaId: null, views: 20 }),
    ]);
    activateTab('metrics.chartsByPersona');
    expectBreakdownBars(['20', '10']);
    expect(breakdownCard().getByRole('button', { name: 'Persona p1 10' })).toBeInTheDocument();
    expect(breakdownCard().getByRole('button', { name: 'metrics.noPersona 20' })).toBeInTheDocument();
  });

  it('returns to the provider breakdown after toggling to persona', () => {
    renderCharts([
      row({ postId: 'a', personaId: 'p1', provider: 'youtube', views: 10 }),
      row({ postId: 'b', personaId: null, provider: 'instagram', views: 20 }),
    ]);
    activateTab('metrics.chartsByPersona');
    expect(breakdownCard().getByRole('button', { name: 'Persona p1 10' })).toBeInTheDocument();
    activateTab('metrics.chartsByNetwork');
    expect(breakdownCard().getByRole('button', { name: 'YouTube 10' })).toBeInTheDocument();
    expect(breakdownCard().queryByRole('button', { name: /Persona p1/ })).toBeNull();
    expect(screen.getByText('metrics.chartsByNetwork')).toHaveAttribute('data-state', 'active');
  });


  it('reports the clicked top video to the page', () => {
    const onSelectRow = vi.fn<(item: MetricsRowView) => void>();
    renderCharts([
      row({ postId: 'a', externalId: 'best', views: 500 }),
      row({ postId: 'b', externalId: 'second', views: 9 }),
    ], { onSelectRow });
    fireEvent.click(screen.getByRole('button', { name: /best 500/ }));
    expect(onSelectRow).toHaveBeenCalledTimes(1);
    expect(onSelectRow.mock.calls[0][0].postId).toBe('a');
  });

  it('plots one scatter dot per post with a network legend and median lines', () => {
    renderCharts([
      row({ postId: 'a', provider: 'youtube', views: 100, likes: 10, comments: 3, saves: 1 }),
      row({ postId: 'b', provider: 'instagram', views: 500, likes: 10, comments: 0, saves: 0 }),
      row({ postId: 'c', provider: 'youtube', views: 20, likes: 4, comments: 0, saves: 0 }),
    ]);
    const card = within(screen.getByRole('region', { name: 'metrics.chartsScatterTitle' }));
    expect(card.getByTestId('scatter-chart')).toBeInTheDocument();
    expect(card.getByText('YouTube')).toBeInTheDocument();
    expect(card.getByText('Instagram')).toBeInTheDocument();
    expect(card.getByRole('button', { name: '100 0.14' })).toBeInTheDocument();
    expect(card.getByRole('button', { name: '500 0.02' })).toBeInTheDocument();
    const lines = card.getAllByTestId('reference-line');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toHaveAttribute('data-x', '100');
    expect(lines[1]).toHaveAttribute('data-y', '0.14');
  });

  it('uses a log scale on the scatter views axis', () => {
    renderCharts([row({ postId: 'a', views: 500, likes: 10, comments: 0, saves: 0 })]);
    const card = within(screen.getByRole('region', { name: 'metrics.chartsScatterTitle' }));
    const xTick = card.getByTestId('x-tick');
    expect(xTick).toHaveAttribute('data-scale', 'log');
    expect(xTick).toHaveAttribute('data-domain', '[1,"auto"]');
  });

  it('renders the scatter tooltip rows naming the network', () => {
    const point = {
      row: row({ externalId: 'clip-9' }),
      provider: 'youtube',
      views: 100,
      engagement: 14,
      engagementRate: 0.14,
    };
    render(
      <ScatterTooltip
        active
        payload={[{ payload: point }]}
        rowTitle={(item) => item.externalId}
        networkLabel="Network"
        viewsLabel="Views"
        engagementLabel="Engagement"
        rateLabel="Engagement rate"
        formatNumber={(value) => value.toLocaleString('en-US')}
        formatPercent={(value) => new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(value)}
      />,
    );
    expect(screen.getByText('clip-9')).toBeInTheDocument();
    expect(screen.getByText('YouTube')).toBeInTheDocument();
    expect(screen.getByText('100')).toBeInTheDocument();
    expect(screen.getByText('14')).toBeInTheDocument();
    expect(screen.getByText('14%')).toBeInTheDocument();
  });

  it('pins the scatter legend swatches, series props, axes, medians and config', () => {
    const unknownProvider = (name: string): MetricsRowView['provider'] => name as MetricsRowView['provider'];
    renderCharts([
      row({ postId: 'a', provider: 'youtube', views: 100, likes: 10, comments: 3, saves: 1 }),
      row({ postId: 'b', provider: 'facebook', views: 100, likes: 10, comments: 3, saves: 1 }),
      row({ postId: 'c', provider: 'telegram', views: 100, likes: 10, comments: 3, saves: 1 }),
      row({ postId: 'd', provider: unknownProvider('alpha'), views: 100, likes: 10, comments: 3, saves: 1 }),
      row({ postId: 'e', provider: unknownProvider('epsilon'), views: 100, likes: 10, comments: 3, saves: 1 }),
      row({ postId: 'f', provider: unknownProvider('delta'), views: 100, likes: 10, comments: 3, saves: 1 }),
    ]);
    const card = within(screen.getByRole('region', { name: 'metrics.chartsScatterTitle' }));
    expect(card.getByRole('heading', { name: 'metrics.chartsScatterTitle' })).toBeInTheDocument();
    const legend = card.getByRole('list', { name: 'metrics.chartsByNetwork' });
    const swatches = within(legend).getAllByRole('listitem').map((item) => {
      const span = item.querySelector('span');
      return [item.textContent, span?.className, span?.style.backgroundColor];
    });
    expect(swatches).toEqual([
      ['alpha', 'size-2.5 shrink-0 rounded-none [clip-path:polygon(50%_0,100%_35%,79%_100%,21%_100%,0_35%)]', 'var(--chart-1)'],
      ['delta', 'size-2.5 shrink-0 rounded-full', 'var(--chart-3)'],
      ['epsilon', 'size-2.5 shrink-0 rounded-none [clip-path:polygon(50%_100%,0_0,100%_0)]', 'var(--chart-4)'],
      ['Facebook', 'size-2.5 shrink-0 rotate-45 rounded-[2px]', 'var(--chart-1)'],
      ['Telegram', 'size-2.5 shrink-0 rounded-none [clip-path:polygon(50%_0,100%_100%,0_100%)]', 'var(--chart-1)'],
      ['YouTube', 'size-2.5 shrink-0 rounded-full', 'var(--chart-1)'],
    ]);
    const series = card.getAllByTestId('scatter-series').map((el) => [
      el.getAttribute('data-name'), el.getAttribute('data-fill'), el.getAttribute('data-shape'),
      el.getAttribute('data-fillopacity'), el.getAttribute('data-stroke'),
      el.getAttribute('data-strokewidth'), el.getAttribute('data-animation'), el.getAttribute('data-classname'),
    ]);
    expect(series).toEqual([
      ['alpha', 'var(--chart-1)', 'pentagon', '0.9', 'var(--card)', '1', 'false', 'cursor-pointer'],
      ['delta', 'var(--chart-3)', 'circle', '0.9', 'var(--card)', '1', 'false', 'cursor-pointer'],
      ['epsilon', 'var(--chart-4)', 'wye', '0.9', 'var(--card)', '1', 'false', 'cursor-pointer'],
      ['Facebook', 'var(--chart-1)', 'diamond', '0.9', 'var(--card)', '1', 'false', 'cursor-pointer'],
      ['Telegram', 'var(--chart-1)', 'triangle', '0.9', 'var(--card)', '1', 'false', 'cursor-pointer'],
      ['YouTube', 'var(--chart-1)', 'circle', '0.9', 'var(--card)', '1', 'false', 'cursor-pointer'],
    ]);
    expect(JSON.parse(card.getByTestId('chart-container').getAttribute('data-config') ?? '{}')).toEqual({
      alpha: { label: 'alpha', color: 'var(--chart-1)' },
      delta: { label: 'delta', color: 'var(--chart-3)' },
      epsilon: { label: 'epsilon', color: 'var(--chart-4)' },
      facebook: { label: 'Facebook', color: 'var(--chart-1)' },
      telegram: { label: 'Telegram', color: 'var(--chart-1)' },
      youtube: { label: 'YouTube', color: 'var(--chart-1)' },
    });
    expect(card.getByTestId('scatter-chart')).toHaveAttribute('data-margin', '{"left":8,"right":12,"top":8,"bottom":28}');
    const xTick = card.getByTestId('x-tick');
    expect(xTick).toHaveAttribute('data-type', 'number');
    expect(xTick).toHaveAttribute('data-tickline', 'false');
    expect(xTick).toHaveAttribute('data-axisline', 'false');
    expect(JSON.parse(xTick.getAttribute('data-label') ?? '{}')).toEqual({ value: 'metrics.chartsMetricViews', position: 'insideBottom', offset: -4 });
    const yTick = card.getByTestId('y-tick');
    expect(yTick).toHaveAttribute('data-width', '72');
    expect(yTick).toHaveTextContent('150,000%');
    expect(JSON.parse(yTick.getAttribute('data-label') ?? '{}')).toEqual({ value: 'metrics.chartsEngagementRate', angle: -90, position: 'insideLeft' });
    const zAxis = card.getByTestId('z-axis');
    expect(zAxis).toHaveAttribute('data-type', 'number');
    expect(zAxis).toHaveAttribute('data-datakey', 'engagementRate');
    expect(zAxis).toHaveAttribute('data-range', '[64,64]');
    const grid = card.getByTestId('grid-props');
    expect(grid).toHaveAttribute('data-horizontal', '');
    expect(grid).toHaveAttribute('data-vertical', '');
    const lines = card.getAllByTestId('reference-line');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0].getAttribute('data-label') ?? '{}')).toEqual({ value: '100', position: 'insideTopRight', fill: 'var(--muted-text)', fontSize: 11 });
    expect(JSON.parse(lines[1].getAttribute('data-label') ?? '{}')).toEqual({ value: '14%', position: 'insideTopLeft', fill: 'var(--muted-text)', fontSize: 11 });
    expect(lines[0]).toHaveAttribute('data-stroke', 'var(--muted-text)');
    expect(lines[0]).toHaveAttribute('data-dash', '4 4');
    expect(card.getByText('metrics.chartsScatterMedians {"views":"100","rate":"14%"}')).toBeInTheDocument();
    expect(card.queryByText(/chartsWithoutScatterData/)).toBeNull();
  });

  it('renders no scatter tooltip when inactive or without a point', () => {
    const point = { row: row(), provider: 'youtube', views: 100, engagement: 14, engagementRate: 0.14 };
    const props = {
      rowTitle: (item: MetricsRowView): string => item.externalId,
      networkLabel: 'Network',
      viewsLabel: 'Views',
      engagementLabel: 'Engagement',
      rateLabel: 'Engagement rate',
      formatNumber: (value: number): string => String(value),
      formatPercent: (value: number): string => String(value),
    };
    const inactive = render(<ScatterTooltip active={false} payload={[{ payload: point }]} {...props} />);
    expect(inactive.container.firstChild).toBeNull();
    inactive.unmount();
    const noPayload = render(<ScatterTooltip active payload={undefined} {...props} />);
    expect(noPayload.container.firstChild).toBeNull();
    noPayload.unmount();
    const emptyPayload = render(<ScatterTooltip active payload={[]} {...props} />);
    expect(emptyPayload.container.firstChild).toBeNull();
    emptyPayload.unmount();
    const barePayload = render(<ScatterTooltip active payload={[{}]} {...props} />);
    expect(barePayload.container.firstChild).toBeNull();
    barePayload.unmount();
  });

  it('states a single excluded scatter row with the singular key', () => {
    renderCharts([
      row({ postId: 'a', views: 100, likes: 10, comments: 3, saves: 1 }),
      row({ postId: 'b', views: 0, likes: 5, comments: 1, saves: 1 }),
    ]);
    const card = within(screen.getByRole('region', { name: 'metrics.chartsScatterTitle' }));
    expect(card.getByText('metrics.chartsWithoutScatterDataOne {"count":1}')).toBeInTheDocument();
    expect(card.getByTestId('scatter-chart')).toBeInTheDocument();
  });

  it('reports the clicked scatter dot to the page', () => {
    const onSelectRow = vi.fn<(item: MetricsRowView) => void>();
    renderCharts([
      row({ postId: 'a', externalId: 'dot', views: 500, likes: 10, comments: 0, saves: 0 }),
    ], { onSelectRow });
    const card = within(screen.getByRole('region', { name: 'metrics.chartsScatterTitle' }));
    fireEvent.click(card.getByRole('button', { name: '500 0.02' }));
    expect(onSelectRow).toHaveBeenCalledTimes(1);
    expect(onSelectRow.mock.calls[0][0].postId).toBe('a');
  });

  it('states the rows left out of the scatter and shows its empty state', () => {
    renderCharts([
      row({ postId: 'a', views: 0, likes: 5, comments: 1, saves: 1 }),
      row({ postId: 'b', views: null, likes: 5, comments: 1, saves: 1 }),
      row({ postId: 'c', views: 10, likes: null, comments: null, saves: null }),
    ]);
    const card = within(screen.getByRole('region', { name: 'metrics.chartsScatterTitle' }));
    expect(card.getByText('metrics.chartsEmpty')).toBeInTheDocument();
    expect(card.getByText('metrics.chartsWithoutScatterData {"count":3}')).toBeInTheDocument();
    expect(card.queryByTestId('scatter-chart')).not.toBeInTheDocument();
  });

  it('draws a 7x8 heatmap of medians with post counts, legend and cell tooltips', () => {
    const mondayAt = (hour: number): string => new Date(2024, 0, 1, hour, 0, 0, 0).toISOString();
    renderCharts([
      row({ postId: 'a', publishedAt: mondayAt(9), views: 100, likes: 4 }),
      row({ postId: 'b', publishedAt: mondayAt(10), views: 300, likes: 8 }),
    ]);
    const card = within(screen.getByRole('region', { name: 'metrics.chartsHeatmapTitle' }));
    const cells = card.getAllByTestId('heatmap-cell');
    expect(cells).toHaveLength(56);
    const cell = (weekday: string, band: string): HTMLElement => {
      const found = cells.find(
        (item) => item.getAttribute('data-weekday') === weekday && item.getAttribute('data-band') === band,
      );
      expect(found).toBeDefined();
      return found as HTMLElement;
    };
    const mondayMorning = cell('1', '3');
    expect(mondayMorning).toHaveAttribute('data-median', '200');
    expect(mondayMorning).toHaveAttribute('data-count', '2');
    expect(mondayMorning).toHaveTextContent('n=2');
    expect(mondayMorning.getAttribute('title')).toContain('metrics.chartsHeatmapCell');
    expect(mondayMorning.getAttribute('title')).toContain('"weekday":"Mon"');
    expect(mondayMorning.getAttribute('title')).toContain('"band":"09–12"');
    expect(mondayMorning.getAttribute('title')).toContain('"median":"200"');
    expect(mondayMorning.getAttribute('title')).toContain('"metric":"metrics.chartsMetricViews"');
    const empty = cell('3', '4');
    expect(empty).toHaveAttribute('data-median', '');
    expect(empty).toHaveAttribute('data-count', '0');
    expect(empty).toHaveTextContent('—');
    expect(empty).not.toHaveTextContent('n=0');
    expect(empty.getAttribute('title')).toContain('metrics.chartsHeatmapCellEmpty');
    expect(card.getByText('metrics.chartsHeatmapLower')).toBeInTheDocument();
    expect(card.getByText('metrics.chartsHeatmapHigher')).toBeInTheDocument();
    expect(card.getByText('metrics.chartsHeatmapNoPosts')).toBeInTheDocument();
  });

  it('shows the heatmap legend min and max median values', () => {
    const at = (day: number, hour: number): string => new Date(2024, 0, day, hour, 0, 0, 0).toISOString();
    renderCharts([
      row({ postId: 'a', publishedAt: at(1, 9), views: 100 }),
      row({ postId: 'b', publishedAt: at(2, 9), views: 50 }),
    ]);
    const card = within(screen.getByRole('region', { name: 'metrics.chartsHeatmapTitle' }));
    expect(card.getByText('metrics.chartsHeatmapMetric {"metric":"metrics.chartsMetricViews"}')).toBeInTheDocument();
    const legend = within(card.getByRole('list'));
    expect(legend.getByText('50')).toBeInTheDocument();
    expect(legend.getByText('100')).toBeInTheDocument();
  });

  it('re-medians the heatmap when the shared metric toggle changes', () => {
    const mondayAt = (hour: number): string => new Date(2024, 0, 1, hour, 0, 0, 0).toISOString();
    renderCharts([
      row({ postId: 'a', publishedAt: mondayAt(9), views: 100, likes: 4 }),
      row({ postId: 'b', publishedAt: mondayAt(10), views: 300, likes: 8 }),
    ]);
    const cell = (): HTMLElement => {
      const card = within(screen.getByRole('region', { name: 'metrics.chartsHeatmapTitle' }));
      const found = card.getAllByTestId('heatmap-cell').find(
        (item) => item.getAttribute('data-weekday') === '1' && item.getAttribute('data-band') === '3',
      );
      expect(found).toBeDefined();
      return found as HTMLElement;
    };
    expect(cell()).toHaveAttribute('data-median', '200');
    activateTab('metrics.chartsMetricLikes');
    expect(cell()).toHaveAttribute('data-median', '6');
  });

  it('shows the heatmap empty state and states rows without a publish date', () => {
    renderCharts([row({ postId: 'a', publishedAt: '', views: 100 })]);
    const card = within(screen.getByRole('region', { name: 'metrics.chartsHeatmapTitle' }));
    expect(card.getByText('metrics.chartsEmpty')).toBeInTheDocument();
    expect(card.getByText('metrics.chartsWithoutPublishDateOne {"count":1}')).toBeInTheDocument();
    expect(card.queryByTestId('heatmap-grid')).not.toBeInTheDocument();
  });

  it('pins heatmap cell levels, classes, tints, headers and legend at every level', () => {
    const at = (day: number, hour: number): string => new Date(2024, 0, day, hour, 0, 0, 0).toISOString();
    renderCharts([
      row({ postId: 'a', publishedAt: at(1, 9), views: 100 }),
      row({ postId: 'b', publishedAt: at(2, 9), views: 200 }),
      row({ postId: 'c', publishedAt: at(3, 9), views: 300 }),
      row({ postId: 'd', publishedAt: at(4, 9), views: 400 }),
      row({ postId: 'e', publishedAt: at(5, 9), views: 500 }),
    ]);
    const card = within(screen.getByRole('region', { name: 'metrics.chartsHeatmapTitle' }));
    expect(card.getByRole('heading', { name: 'metrics.chartsHeatmapTitle' })).toBeInTheDocument();
    const grid = card.getByTestId('heatmap-grid');
    expect(grid.style.gridTemplateColumns).toBe('2.5rem repeat(8, minmax(2.75rem, 1fr))');
    const spanTexts = [...grid.children].filter((el) => el.tagName === 'SPAN').map((el) => el.textContent);
    expect(spanTexts).toEqual(['', '00–03', '03–06', '06–09', '09–12', '12–15', '15–18', '18–21', '21–24', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    const cells = card.getAllByTestId('heatmap-cell');
    expect(cells).toHaveLength(56);
    const cell = (weekday: string, band: string): HTMLElement => {
      const found = cells.find((item) => item.getAttribute('data-weekday') === weekday && item.getAttribute('data-band') === band);
      expect(found).toBeDefined();
      return found as HTMLElement;
    };
    const plainClass = 'flex min-h-9 flex-col items-center justify-center rounded-md px-0.5 py-1 text-center text-ink';
    const expectations: Array<[string, string, string, string]> = [
      ['1', '0', '16%', plainClass],
      ['2', '1', '34%', plainClass],
      ['3', '2', '52%', plainClass],
      ['4', '3', '72%', 'flex min-h-9 flex-col items-center justify-center rounded-md px-0.5 py-1 text-center text-ink dark:text-[var(--background)]'],
      ['5', '4', '100%', plainClass],
    ];
    const medians = ['100', '200', '300', '400', '500'];
    expectations.forEach(([weekday, level, tint, klass], index) => {
      const found = cell(weekday, '3');
      expect(found).toHaveAttribute('data-level', level);
      expect(found).toHaveAttribute('data-median', medians[index]);
      expect(found).toHaveAttribute('data-count', '1');
      expect(found.className).toBe(klass);
      expect(found.textContent).toBe(`${medians[index]}n=1`);
      expect(found.style.backgroundColor).toContain(`var(--chart-1) ${tint}`);
      expect(found.getAttribute('aria-label')).toContain('metrics.chartsHeatmapCell');
      expect(found.getAttribute('aria-label')).toContain(`"count":1`);
    });
    expect(cell('5', '3').style.color).toContain('var(--background)');
    expect(cell('4', '3').style.color).toBe('');
    expect(cell('1', '3').style.color).toBe('');
    const empty = cell('6', '3');
    expect(empty).toHaveAttribute('data-level', '-1');
    expect(empty).toHaveAttribute('data-median', '');
    expect(empty).toHaveAttribute('data-count', '0');
    expect(empty.className).toBe('flex min-h-9 flex-col items-center justify-center rounded-md border border-dashed border-line bg-surface px-0.5 py-1 text-center text-muted-text');
    expect(empty.textContent).toBe('—');
    expect(empty.style.backgroundColor).toBe('');
    const legend = card.getByRole('list', { name: 'metrics.chartsHeatmapTitle' });
    const legendItems = [...legend.querySelectorAll(':scope > li')];
    expect(legendItems.map((item) => item.textContent)).toEqual([
      'metrics.chartsHeatmapLower100', '', '', '', '', '', 'metrics.chartsHeatmapHigher500', 'metrics.chartsHeatmapNoPosts',
    ]);
    const tints = legendItems.slice(1, 6).map((item) => item.getAttribute('style') ?? '');
    expect(tints).toEqual(['16', '34', '52', '72', '100'].map((tint) => `background-color: color-mix(in srgb, var(--chart-1) ${tint}%, transparent);`));
    expect(card.queryByText(/chartsWithoutPublishDate/)).toBeNull();
    expect(card.queryByText(/chartsWithoutMetric/)).toBeNull();
  });

  it('labels heatmap weekdays in pt-BR when the locale is pt', () => {
    setLocale('pt');
    const at = (hour: number): string => new Date(2024, 0, 1, hour, 0, 0, 0).toISOString();
    renderCharts([row({ postId: 'a', publishedAt: at(9), views: 100 })]);
    const card = within(screen.getByRole('region', { name: 'metrics.chartsHeatmapTitle' }));
    const grid = card.getByTestId('heatmap-grid');
    const spanTexts = [...grid.children].filter((el) => el.tagName === 'SPAN').map((el) => el.textContent);
    expect(spanTexts).toContain('seg.');
    expect(spanTexts).not.toContain('Mon');
    expect(spanTexts).toContain('00–03');
    expect(spanTexts).toContain('21–24');
  });

  it('states plural heatmap rows without a publish date and one without the metric', () => {
    renderCharts([
      row({ postId: 'a', publishedAt: '', views: 100 }),
      row({ postId: 'b', publishedAt: '', views: 100 }),
      row({ postId: 'c', publishedAt: new Date(2024, 0, 1, 9, 0, 0, 0).toISOString(), views: null }),
    ]);
    const card = within(screen.getByRole('region', { name: 'metrics.chartsHeatmapTitle' }));
    expect(card.getByText('metrics.chartsWithoutPublishDate {"count":2}')).toBeInTheDocument();
    expect(card.getByText('metrics.chartsWithoutMetricOne {"count":1,"metric":"metrics.chartsmetricviews"}')).toBeInTheDocument();
  });

  it('draws the publish-failure pareto bars with the cumulative line and the 80% mark', () => {
    renderCharts([row()], {
      publishFailures: {
        ...EMPTY_PUBLISH_FAILURES,
        total: 5,
        bars: [
          { provider: 'youtube', category: 'auth', count: 3, cumulativePct: 60 },
          { provider: 'instagram', category: 'rate_limit', count: 2, cumulativePct: 100 },
        ],
      },
    });
    const card = within(screen.getByRole('region', { name: 'metrics.chartsParetoTitle' }));
    expect(card.getByTestId('composed-chart')).toBeInTheDocument();
    expect(card.getByTestId('composed-chart')).toHaveAttribute('data-layout', 'vertical');
    expect(card.getByRole('button', { name: 'YouTube · metrics.chartsParetoCatAuth 3' })).toBeInTheDocument();
    expect(card.getByRole('button', { name: 'Instagram · metrics.chartsParetoCatRateLimit 2' })).toBeInTheDocument();
    const barNames = within(card.getByTestId('composed-chart')).getAllByRole('button').map((button) => button.textContent);
    expect(barNames).toEqual(['Instagram · metrics.chartsParetoCatRateLimit 2', 'YouTube · metrics.chartsParetoCatAuth 3']);
    const lines = card.getAllByTestId('reference-line');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveAttribute('data-x', '80');
    expect(lines[0]).toHaveAttribute('data-y', 'none');
    expect(card.getByTestId('chart-tooltip-cumulative')).toHaveTextContent('metrics.chartsParetoCumulative: 66.7%');
    expect(card.getByText('metrics.chartsParetoFailures')).toBeInTheDocument();
    expect(card.getByText('metrics.chartsParetoCumulative')).toBeInTheDocument();
    expect(card.getByText('metrics.chartsParetoCrossing {"label":"Instagram · metrics.chartsParetoCatRateLimit"}')).toBeInTheDocument();
    expect(card.getByText(/metrics\.chartsParetoBarLine \{"label":"YouTube/)).toBeInTheDocument();
  });

  it('pins every pareto category, the null-provider bar, the exact-80 crossing and chart props', () => {
    renderCharts([row()], {
      publishFailures: {
        ...EMPTY_PUBLISH_FAILURES,
        total: 9,
        bars: [
          { provider: 'youtube', category: 'auth', count: 3, cumulativePct: 60 },
          { provider: 'instagram', category: 'rate_limit', count: 2, cumulativePct: 80 },
          { provider: 'bluesky', category: 'provider', count: 1, cumulativePct: 85 },
          { provider: 'linkedin', category: 'validation', count: 1, cumulativePct: 90 },
          { provider: 'threads', category: 'other', count: 1, cumulativePct: 95 },
          { provider: null, category: 'other', count: 1, cumulativePct: 100 },
        ],
      },
    });
    const card = within(screen.getByRole('region', { name: 'metrics.chartsParetoTitle' }));
    expect(card.getByRole('heading', { name: 'metrics.chartsParetoTitle' })).toBeInTheDocument();
    expect(card.getAllByRole('list', { name: 'metrics.chartsParetoTitle' })).toHaveLength(2);
    const barNames = within(card.getByTestId('composed-chart')).getAllByRole('button').map((button) => button.textContent);
    expect(barNames).toEqual([
      'metrics.chartsParetoOther 1',
      'Threads · metrics.chartsParetoCatOther 1',
      'LinkedIn · metrics.chartsParetoCatValidation 1',
      'Bluesky · metrics.chartsParetoCatProvider 1',
      'Instagram · metrics.chartsParetoCatRateLimit 2',
      'YouTube · metrics.chartsParetoCatAuth 3',
    ]);
    const srList = card.getAllByRole('list', { name: 'metrics.chartsParetoTitle' })[1];
    expect(within(srList).getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'metrics.chartsParetoBarLine {"label":"YouTube · metrics.chartsParetoCatAuth","count":"3","pct":"60%"}',
      'metrics.chartsParetoBarLine {"label":"Instagram · metrics.chartsParetoCatRateLimit","count":"2","pct":"80%"}',
      'metrics.chartsParetoBarLine {"label":"Bluesky · metrics.chartsParetoCatProvider","count":"1","pct":"85%"}',
      'metrics.chartsParetoBarLine {"label":"LinkedIn · metrics.chartsParetoCatValidation","count":"1","pct":"90%"}',
      'metrics.chartsParetoBarLine {"label":"Threads · metrics.chartsParetoCatOther","count":"1","pct":"95%"}',
      'metrics.chartsParetoBarLine {"label":"metrics.chartsParetoOther","count":"1","pct":"100%"}',
    ]);
    expect(card.getByText('metrics.chartsParetoCrossing {"label":"Instagram · metrics.chartsParetoCatRateLimit"}')).toBeInTheDocument();
    expect(card.getByTestId('chart-tooltip')).toHaveTextContent('value: 1,500');
    expect(card.getByTestId('chart-tooltip-count')).toHaveTextContent('metrics.chartsParetoFailures: 1,500');
    expect(card.getByTestId('chart-tooltip-cumulative')).toHaveTextContent('metrics.chartsParetoCumulative: 66.7%');
    expect(JSON.parse(card.getByTestId('chart-tooltip-cursor').getAttribute('data-cursor') ?? '{}')).toEqual({ fill: 'var(--color-count)', fillOpacity: 0.12 });
    expect(JSON.parse(card.getByTestId('chart-container').getAttribute('data-config') ?? '{}')).toEqual({
      count: { label: 'metrics.chartsParetoFailures', color: 'var(--chart-1)' },
      cumulativePct: { label: 'metrics.chartsParetoCumulative', color: 'var(--chart-2)' },
    });
    expect(card.getByTestId('composed-chart')).toHaveAttribute('data-margin', '{"left":8,"right":16,"top":20,"bottom":28}');
    expect(card.getByTestId('grid-props')).toHaveAttribute('data-horizontal', 'false');
    const xTicks = card.getAllByTestId('x-tick');
    const countAxis = xTicks.find((el) => el.getAttribute('data-xaxis-id') === 'count');
    const cumulativeAxis = xTicks.find((el) => el.getAttribute('data-xaxis-id') === 'cumulative');
    expect(countAxis).toBeDefined();
    expect(countAxis).toHaveTextContent('1.5K');
    expect(countAxis).toHaveAttribute('data-type', 'number');
    expect(countAxis).toHaveAttribute('data-tickline', 'false');
    expect(countAxis).toHaveAttribute('data-axisline', 'false');
    expect(JSON.parse(countAxis?.getAttribute('data-label') ?? '{}')).toEqual({ value: 'metrics.chartsParetoFailures', position: 'insideBottom', offset: -4 });
    expect(cumulativeAxis).toBeDefined();
    expect(cumulativeAxis).toHaveTextContent('1,500%');
    expect(cumulativeAxis).toHaveAttribute('data-domain', '[0,100]');
    expect(cumulativeAxis).toHaveAttribute('data-orientation', 'top');
    expect(JSON.parse(cumulativeAxis?.getAttribute('data-label') ?? '{}')).toEqual({ value: 'metrics.chartsParetoCumulative', position: 'insideTop', offset: -4 });
    const yTick = card.getByTestId('y-tick');
    expect(yTick).toHaveAttribute('data-width', '168');
    expect(yTick).toHaveAttribute('data-type', 'category');
    expect(yTick).toHaveAttribute('data-tickline', 'false');
    expect(yTick).toHaveAttribute('data-axisline', 'false');
    expect(card.getByTestId('y-label-truncation').textContent).toBe(`${'a'.repeat(27)}…|${'a'.repeat(28)}|${'a'.repeat(27)}`);
    const reference = card.getByTestId('reference-line');
    expect(reference).toHaveAttribute('data-xaxis-id', 'cumulative');
    expect(reference).toHaveAttribute('data-stroke', 'var(--muted-text)');
    expect(reference).toHaveAttribute('data-dash', '4 4');
    expect(JSON.parse(reference.getAttribute('data-label') ?? '{}')).toEqual({ value: '80%', position: 'insideTopRight', fill: 'var(--muted-text)', fontSize: 11 });
    const barProps = card.getByTestId('bar-props');
    expect(barProps).toHaveAttribute('data-datakey', 'count');
    expect(barProps).toHaveAttribute('data-fill', 'var(--color-count)');
    expect(barProps).toHaveAttribute('data-radius', '[0,4,4,0]');
    expect(barProps).toHaveAttribute('data-xaxis-id', 'count');
    expect(barProps).toHaveAttribute('data-animation', 'false');
    expect(JSON.parse(barProps.getAttribute('data-label') ?? '{}')).toEqual({ position: 'right', fill: 'var(--ink)', fontSize: 12 });
    expect(card.getByTestId('bar-label-probe').textContent).toBe('|12||||');
    const lineProps = card.getByTestId('line-props');
    expect(lineProps).toHaveAttribute('data-datakey', 'cumulativePct');
    expect(lineProps).toHaveAttribute('data-stroke', 'var(--color-cumulativePct)');
    expect(lineProps).toHaveAttribute('data-strokewidth', '2');
    expect(lineProps).toHaveAttribute('data-type', 'monotone');
    expect(lineProps).toHaveAttribute('data-xaxis-id', 'cumulative');
    expect(lineProps).toHaveAttribute('data-animation', 'false');
    expect(lineProps).toHaveAttribute('data-dot', '{"r":2.5}');
    const failuresItem = card.getByText('metrics.chartsParetoFailures').closest('li');
    expect(failuresItem?.querySelector('span')?.style.backgroundColor).toBe('var(--chart-1)');
    const cumulativeItem = card.getByText('metrics.chartsParetoCumulative').closest('li');
    const cumulativeSwatch = cumulativeItem?.querySelector('span');
    expect(cumulativeSwatch?.style.borderColor).toBe('var(--chart-2)');
    expect(cumulativeSwatch?.className).toContain('border-t-2');
    expect(cumulativeSwatch?.className).toContain('border-dashed');
  });

  it('falls back to the empty 28d pareto defaults when no failure data was loaded', () => {
    render(<MetricsParetoCard data={undefined} />);
    const card = within(screen.getByRole('region', { name: 'metrics.chartsParetoTitle' }));
    expect(card.getByRole('tab', { name: 'metrics.chartsParetoLast28d' })).toHaveAttribute('data-state', 'active');
    expect(card.getByRole('tab', { name: 'metrics.chartsParetoLast7d' })).toHaveAttribute('data-state', 'inactive');
    expect(card.getByText('metrics.chartsEmpty')).toBeInTheDocument();
    expect(card.queryByText('metrics.loadError')).toBeNull();
    expect(card.queryByText('metrics.chartsLoading')).toBeNull();
    expect(card.queryByText('metrics.chartsParetoTruncated')).toBeNull();
  });

  it('shows the pareto truncated footnote when the population was capped', () => {
    renderCharts([row()], {
      publishFailures: {
        ...EMPTY_PUBLISH_FAILURES,
        total: 1,
        truncated: true,
        bars: [{ provider: 'youtube', category: 'auth', count: 1, cumulativePct: 100 }],
      },
    });
    const card = within(screen.getByRole('region', { name: 'metrics.chartsParetoTitle' }));
    expect(card.getByText('metrics.chartsParetoTruncated')).toBeInTheDocument();
  });

  it('shows the pareto empty state when there are no failures in the period', () => {
    renderCharts([row()]);
    const card = within(screen.getByRole('region', { name: 'metrics.chartsParetoTitle' }));
    expect(card.getByText('metrics.chartsEmpty')).toBeInTheDocument();
    expect(card.queryByTestId('composed-chart')).not.toBeInTheDocument();
  });

  it('asks for the other failure period when a period chip is picked', () => {
    const onPeriodChange = vi.fn();
    renderCharts([row()], {
      publishFailures: { ...EMPTY_PUBLISH_FAILURES, period: '28d', onPeriodChange },
    });
    const card = within(screen.getByRole('region', { name: 'metrics.chartsParetoTitle' }));
    activateTab('7d');
    expect(onPeriodChange).toHaveBeenCalledWith('7d');
    expect(card.getByRole('tab', { name: 'metrics.chartsParetoLast7d' })).toBeInTheDocument();
    expect(card.getByRole('tablist', { name: 'metrics.chartsParetoPeriod' })).toBeInTheDocument();
  });

  it('states the rows excluded from the sums and the truncation', () => {
    renderCharts([
      row({ postId: 'a', views: null }),
      row({ postId: 'b', publishedAt: '', views: 9 }),
      row({ postId: 'c', views: 4 }),
    ], { truncated: true });
    expect(screen.getAllByText('metrics.chartsWithoutView {"count":1}')).toHaveLength(2);
    expect(screen.getAllByText('metrics.chartsWithoutPublishDateOne {"count":1}')).toHaveLength(2);
    expect(screen.getAllByText('metrics.chartsTruncated {"limit":500}')).toHaveLength(5);
  });




  it('shows metric labels and grouped values in the chart tooltips', () => {
    renderCharts([row({ views: 100 })]);
    expect(screen.getAllByText('metrics.chartsMetricViews: 1,500')).toHaveLength(3);
  });

  it('relabels the over-time tooltip when the metric toggle changes', () => {
    renderCharts([row({ views: 100 })]);
    activateTab('metrics.chartsMetricEngagement');
    expect(screen.getAllByText('metrics.chartsMetricEngagement: 1,500')).toHaveLength(1);
    expect(screen.getAllByText('metrics.chartsMetricViews: 1,500')).toHaveLength(2);
  });



  it('truncates long top-video labels on the axis and leaves short ones untouched', () => {
    renderCharts([row({ views: 100 })]);
    const ticks = screen.getAllByTestId('y-tick').map((el) => el.textContent ?? '');
    expect(ticks).toContain(`${'a'.repeat(19)}…|${'a'.repeat(19)}…|${'a'.repeat(20)}`);
  });

  it('formats the over-time day axis and compact value axis', () => {
    renderCharts([row({ views: 100 })]);
    const overTime = within(screen.getByLabelText('metrics.chartsOverTimeTitle'));
    expect(overTime.getByTestId('x-tick')).toHaveTextContent('Oct 21, 2026');
    expect(overTime.getByTestId('y-tick')).toHaveTextContent('1.5K');
  });

  it('states the excluded-metric caption with the lowercase metric name per metric', () => {
    renderCharts([
      row({ postId: 'a', views: null, likes: null, comments: null, saves: null }),
      row({ postId: 'b', views: 10, likes: null, comments: 5, saves: 2 }),
    ]);
    expect(screen.getAllByText('metrics.chartsWithoutMetricOne {"count":1,"metric":"metrics.chartsmetricviews"}')).toHaveLength(2);
    activateTab('metrics.chartsMetricLikes');
    expect(screen.getAllByText('metrics.chartsWithoutMetric {"count":2,"metric":"metrics.chartsmetriclikes"}')).toHaveLength(2);
    activateTab('metrics.chartsMetricComments');
    expect(screen.getAllByText('metrics.chartsWithoutMetricOne {"count":1,"metric":"metrics.chartsmetriccomments"}')).toHaveLength(2);
  });



  it('formats legend totals, ticks and tooltips with the pt-BR locale', () => {
    setLocale('pt');
    renderCharts([
      row({ postId: 'a', provider: 'youtube', views: 1500 }),
      row({ postId: 'b', provider: 'instagram', views: 250 }),
    ]);
    expectBreakdownBars(['1.500', '250']);
    expect(screen.getAllByText('metrics.chartsMetricViews: 1.500')).toHaveLength(3);
    const overTime = within(screen.getByLabelText('metrics.chartsOverTimeTitle'));
    expect(overTime.getByTestId('x-tick')).toHaveTextContent('21 de out. de 2026');
    expect(overTime.getByTestId('y-tick')).toHaveTextContent('1,5 mil');
  });
});

describe('readMetricsView', () => {
  it('defaults to the chart view when nothing is stored', () => {
    window.localStorage.clear();
    expect(readMetricsView()).toBe('chart');
  });

  it('returns the stored list only when the viewer saved it', () => {
    window.localStorage.setItem('metrics-view-mode', 'list');
    expect(readMetricsView()).toBe('list');
  });



  it('returns the chart for an unrecognized stored view', () => {
    window.localStorage.setItem('metrics-view-mode', 'garbage');
    expect(readMetricsView()).toBe('chart');
  });
});

describe('writeMetricsView', () => {
  it('persists the chosen view under the storage key', () => {
    window.localStorage.clear();
    writeMetricsView('list');
    expect(window.localStorage.getItem('metrics-view-mode')).toBe('list');
    writeMetricsView('chart');
    expect(window.localStorage.getItem('metrics-view-mode')).toBe('chart');
  });

});

describe('rowElementId', () => {
  it('builds the anchor id from post, provider and external id', () => {
    expect(rowElementId(row({ postId: 'p', provider: 'instagram', externalId: 'e' })))
      .toBe('metric-row-p-instagram-e');
  });
});

describe('MetricsViewToggle', () => {
  it('reports the chosen view', () => {
    const onChange = vi.fn();
    render(<MetricsViewToggle value="list" onChange={onChange} />);
    activateTab('metrics.viewChart');
    expect(onChange).toHaveBeenCalledWith('chart');
  });

  it('marks the current view trigger as active and the other as inactive', () => {
    render(<MetricsViewToggle value="list" onChange={() => {}} />);
    expect(screen.getByText('metrics.viewList')).toHaveAttribute('data-state', 'active');
    expect(screen.getByText('metrics.viewChart')).toHaveAttribute('data-state', 'inactive');
  });
});

describe('without*Key pluralization', () => {
  it('picks singular copy at count 1 and plural above 1', () => {
    expect(withoutViewsKey(1)).toBe('metrics.chartsWithoutView');
    expect(withoutViewsKey(0)).toBe('metrics.chartsWithoutViews');
    expect(withoutViewsKey(2)).toBe('metrics.chartsWithoutViews');
    expect(withoutPublishDateKey(1)).toBe('metrics.chartsWithoutPublishDateOne');
    expect(withoutPublishDateKey(3)).toBe('metrics.chartsWithoutPublishDate');
    expect(withoutMetricKey(1)).toBe('metrics.chartsWithoutMetricOne');
    expect(withoutMetricKey(5)).toBe('metrics.chartsWithoutMetric');
    expect(withoutScatterDataKey(1)).toBe('metrics.chartsWithoutScatterDataOne');
    expect(withoutScatterDataKey(4)).toBe('metrics.chartsWithoutScatterData');
    expect(heatmapCellKey(1)).toBe('metrics.chartsHeatmapCellOne');
    expect(heatmapCellKey(0)).toBe('metrics.chartsHeatmapCell');
    expect(heatmapCellKey(3)).toBe('metrics.chartsHeatmapCell');
  });
});
