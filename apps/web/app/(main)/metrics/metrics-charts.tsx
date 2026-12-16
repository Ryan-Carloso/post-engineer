'use client';

import { useMemo, useState } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useI18n } from '@/lib/i18n/provider';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { isSocialProvider } from '@/lib/providers/registry';
import { METRICS_ROW_LIMIT, type MetricsRowView } from '@/lib/metrics/metrics-query';
import {
  breakdownBy,
  bucketOverTime,
  countWithoutViews,
  dayKeyToDate,
  topVideosByViews,
  type BreakdownGroup,
  type ChartMetric,
} from '@/lib/metrics/metrics-chart-data';
import {
  CARD_CLASS,
  ChartState,
  METRIC_LABEL_KEYS,
  TruncatedCaption,
  formatBarEndValue,
  useChartFormatters,
  withoutMetricKey,
  withoutPublishDateKey,
  withoutViewsKey,
} from './metrics-charts-shared';
import { MetricsScatterCard } from './metrics-scatter-card';
import { MetricsHeatmapCard } from './metrics-heatmap-card';
import { MetricsParetoCard, type PublishFailuresCardData } from './metrics-pareto-card';

export { withoutMetricKey, withoutPublishDateKey, withoutViewsKey } from './metrics-charts-shared';
export { withoutScatterDataKey } from './metrics-scatter-card';
export { heatmapCellKey } from './metrics-heatmap-card';
export type { PublishFailuresCardData } from './metrics-pareto-card';

export type MetricsView = 'chart' | 'list';

const METRICS_VIEW_STORAGE_KEY = 'metrics-view-mode';

export function readMetricsView(): MetricsView {
  try {
    if (typeof window === 'undefined') return 'chart';
    return window.localStorage.getItem(METRICS_VIEW_STORAGE_KEY) === 'list' ? 'list' : 'chart';
  } catch {
    return 'chart';
  }
}

export function writeMetricsView(view: MetricsView): void {
  try {
    window.localStorage.setItem(METRICS_VIEW_STORAGE_KEY, view);
  } catch {
  }
}

export function rowElementId(row: MetricsRowView): string {
  return `metric-row-${row.postId}-${row.provider}-${row.externalId}`;
}

export function MetricsViewToggle({ value, onChange }: { value: MetricsView; onChange: (view: MetricsView) => void }): React.ReactElement {
  const { t } = useI18n();
  return (
    <Tabs
      value={value}
      onValueChange={(next) => {
        if (next === 'chart' || next === 'list') onChange(next);
      }}
    >
      <TabsList>
        <TabsTrigger value="chart">{t('metrics.viewChart')}</TabsTrigger>
        <TabsTrigger value="list">{t('metrics.viewList')}</TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

interface MetricsChartsProps {
  rows: MetricsRowView[];
  isLoading: boolean;
  isError: boolean;
  truncated: boolean;
  personaLabel: (id: string | null) => string;
  rowTitle: (row: MetricsRowView) => string;
  onSelectRow: (row: MetricsRowView) => void;
  publishFailures?: PublishFailuresCardData;
  onRetry?: () => void;
}

export function MetricsCharts({ rows, isLoading, isError, truncated, personaLabel, rowTitle, onSelectRow, publishFailures, onRetry }: MetricsChartsProps): React.ReactElement {
  const { t, locale } = useI18n();
  const [metric, setMetric] = useState<ChartMetric>('views');
  const [breakdownGroup, setBreakdownGroup] = useState<BreakdownGroup>('provider');
  const { formatNumber, formatCompact } = useChartFormatters();
  const formatDay = (day: string): string =>
    dayKeyToDate(day).toLocaleDateString(locale === 'pt' ? 'pt-BR' : 'en-US', { dateStyle: 'medium' });

  const overTime = useMemo(() => bucketOverTime(rows, metric), [rows, metric]);
  const metricLabelKey = METRIC_LABEL_KEYS;

  const breakdown = useMemo(() => breakdownBy(rows, breakdownGroup), [rows, breakdownGroup]);
  const breakdownLabel = (key: string): string =>
    breakdownGroup === 'provider'
      ? (isSocialProvider(key) ? PROVIDER_LABELS[key] : key)
      : key === 'no-persona' ? t('metrics.noPersona') : personaLabel(key);
  const withoutViews = countWithoutViews(rows);

  const top = useMemo(() => topVideosByViews(rows), [rows]);
  const topData = useMemo(
    () => top.map((row) => ({ label: rowTitle(row), value: row.views, row })),
    [top, rowTitle],
  );

  const overTimeConfig: ChartConfig = { value: { label: t(metricLabelKey[metric]), color: 'var(--chart-1)' } };
  const breakdownConfig: ChartConfig = { value: { label: t('metrics.chartsMetricViews'), color: 'var(--chart-1)' } };
  const topConfig: ChartConfig = { value: { label: t('metrics.chartsMetricViews'), color: 'var(--chart-1)' } };

  const footnotes = (extra: string[]): React.ReactNode => (
    <>
      {extra.map((caption) => (
        <p key={caption} className="mt-1 text-xs text-muted-text">{caption}</p>
      ))}
      <TruncatedCaption truncated={truncated} limit={METRICS_ROW_LIMIT} />
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      <section className={CARD_CLASS} aria-label={t('metrics.chartsOverTimeTitle')}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-semibold tracking-[-0.02em] text-ink">{t('metrics.chartsOverTimeTitle')}</h2>
          <Tabs
            value={metric}
            onValueChange={(next) => {
              if (next === 'views' || next === 'engagement' || next === 'likes' || next === 'comments') setMetric(next);
            }}
          >
            <TabsList className="h-auto flex-wrap">
              <TabsTrigger value="views">{t('metrics.chartsMetricViews')}</TabsTrigger>
              <TabsTrigger value="engagement">{t('metrics.chartsMetricEngagement')}</TabsTrigger>
              <TabsTrigger value="likes">{t('metrics.chartsMetricLikes')}</TabsTrigger>
              <TabsTrigger value="comments">{t('metrics.chartsMetricComments')}</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <ChartState isLoading={isLoading} isError={isError} isEmpty={overTime.points.length === 0} onRetry={onRetry}>
          <ChartContainer config={overTimeConfig} className="aspect-auto h-52 w-full">
            <AreaChart data={overTime.points} margin={{ left: 0, right: 12, top: 8, bottom: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis type="category" dataKey="day" tickLine={false} axisLine={false} minTickGap={24} tickFormatter={(day: string) => formatDay(day)} />
              <YAxis width={52} tickLine={false} axisLine={false} tickFormatter={(value: number) => formatCompact(value)} />
              <ChartTooltip content={<ChartTooltipContent
                formatter={(value, name) => `${String(overTimeConfig[String(name)]?.label ?? name)}: ${formatNumber(Number(value))}`}
              />} />
              <Area dataKey="value" type="monotone" stroke="var(--color-value)" fill="var(--color-value)" fillOpacity={0.18} strokeWidth={2} dot={false} isAnimationActive={false} />
            </AreaChart>
          </ChartContainer>
        </ChartState>
        {footnotes([
          ...(overTime.withoutPublishDate > 0 ? [t(withoutPublishDateKey(overTime.withoutPublishDate), { count: overTime.withoutPublishDate })] : []),
          ...(overTime.withoutMetricValue > 0 ? [t(withoutMetricKey(overTime.withoutMetricValue), { count: overTime.withoutMetricValue, metric: t(metricLabelKey[metric]).toLowerCase() })] : []),
        ])}
      </section>

      <section className={CARD_CLASS} aria-label={t('metrics.chartsBreakdownTitle')}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-semibold tracking-[-0.02em] text-ink">{t('metrics.chartsBreakdownTitle')}</h2>
          <Tabs
            value={breakdownGroup}
            onValueChange={(next) => {
              if (next === 'provider' || next === 'persona') setBreakdownGroup(next);
            }}
          >
            <TabsList>
              <TabsTrigger value="provider">{t('metrics.chartsByNetwork')}</TabsTrigger>
              <TabsTrigger value="persona">{t('metrics.chartsByPersona')}</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <ChartState isLoading={isLoading} isError={isError} isEmpty={breakdown.length === 0} onRetry={onRetry}>
          <ChartContainer config={breakdownConfig} className="aspect-auto h-64 w-full">
            <BarChart
              data={breakdown.map((item) => ({ label: breakdownLabel(item.key), value: item.value }))}
              layout="vertical"
              margin={{ left: 0, right: 64, top: 4, bottom: 0 }}
            >
              <CartesianGrid horizontal={false} />
              <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={(value: number) => formatCompact(value)} />
              <YAxis type="category" dataKey="label" width={112} tickLine={false} axisLine={false} />
              <ChartTooltip cursor={{ fill: 'var(--color-value)', fillOpacity: 0.12 }} content={<ChartTooltipContent
                formatter={(value, name) => `${String(breakdownConfig[String(name)]?.label ?? name)}: ${formatNumber(Number(value))}`}
              />} />
              <Bar
                dataKey="value"
                fill="var(--color-value)"
                radius={[0, 4, 4, 0]}
                isAnimationActive={false}
                label={{
                  position: 'right',
                  fill: 'var(--ink)',
                  fontSize: 12,
                  formatter: (value: unknown) => formatBarEndValue(value, formatNumber),
                }}
              />
            </BarChart>
          </ChartContainer>
        </ChartState>
        {footnotes(withoutViews > 0 ? [t(withoutViewsKey(withoutViews), { count: withoutViews })] : [])}
      </section>

      <section className={CARD_CLASS} aria-label={t('metrics.chartsTopTitle')}>
        <h2 className="text-base font-semibold tracking-[-0.02em] text-ink">{t('metrics.chartsTopTitle')}</h2>
        <ChartState isLoading={isLoading} isError={isError} isEmpty={topData.length === 0} onRetry={onRetry}>
          <ChartContainer config={topConfig} className="aspect-auto h-72 w-full">
            <BarChart
              data={topData}
              layout="vertical"
              margin={{ left: 0, right: 12, top: 4, bottom: 0 }}
            >
              <CartesianGrid horizontal={false} />
              <XAxis type="number" tickLine={false} axisLine={false} tickFormatter={(value: number) => formatCompact(value)} />
              <YAxis
                type="category"
                dataKey="label"
                width={128}
                tickLine={false}
                axisLine={false}
                tickFormatter={(label: string) => (label.length > 20 ? `${label.slice(0, 19)}…` : label)}
              />
              <ChartTooltip cursor={{ fill: 'var(--color-value)', fillOpacity: 0.12 }} content={<ChartTooltipContent
                formatter={(value, name) => `${String(topConfig[String(name)]?.label ?? name)}: ${formatNumber(Number(value))}`}
              />} />
              <Bar
                dataKey="value"
                fill="var(--color-value)"
                radius={[0, 4, 4, 0]}
                isAnimationActive={false}
                className="cursor-pointer"
                onClick={(_data: unknown, index: number) => {
                  const selected = topData[index];
                  if (selected !== undefined) onSelectRow(selected.row);
                }}
              />
            </BarChart>
          </ChartContainer>
        </ChartState>
        {footnotes(withoutViews > 0 ? [t(withoutViewsKey(withoutViews), { count: withoutViews })] : [])}
      </section>

      <MetricsScatterCard
        rows={rows}
        isLoading={isLoading}
        isError={isError}
        truncated={truncated}
        rowTitle={rowTitle}
        onSelectRow={onSelectRow}
      />

      <MetricsHeatmapCard
        rows={rows}
        metric={metric}
        isLoading={isLoading}
        isError={isError}
        truncated={truncated}
      />

      <MetricsParetoCard data={publishFailures} />
    </div>
  );
}
