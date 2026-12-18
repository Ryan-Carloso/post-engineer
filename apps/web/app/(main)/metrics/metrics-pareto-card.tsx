'use client';

import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, XAxis, YAxis } from 'recharts';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import { Card } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { SectionCaption, SectionHeader } from '@/components/ui/section-header';
import { useI18n } from '@/lib/i18n/provider';
import type { FailureCategory, FailurePeriod, PublishFailureBar } from '@/lib/metrics/metrics-query';
import { ChartState, formatBarEndValue, providerLabel, useChartFormatters } from './metrics-charts-shared';

export interface PublishFailuresCardData {
  bars: PublishFailureBar[];
  total: number;
  truncated: boolean;
  isLoading: boolean;
  isError: boolean;
  period: FailurePeriod;
  onPeriodChange: (period: FailurePeriod) => void;
}

const EMPTY_PUBLISH_FAILURES: PublishFailuresCardData = {
  bars: [],
  total: 0,
  truncated: false,
  isLoading: false,
  isError: false,
  period: '28d',
  onPeriodChange: () => undefined,
};

const PARETO_CATEGORY_KEYS: Record<FailureCategory, 'metrics.chartsParetoCatAuth' | 'metrics.chartsParetoCatRateLimit' | 'metrics.chartsParetoCatProvider' | 'metrics.chartsParetoCatValidation' | 'metrics.chartsParetoCatOther'> = {
  auth: 'metrics.chartsParetoCatAuth',
  rate_limit: 'metrics.chartsParetoCatRateLimit',
  provider: 'metrics.chartsParetoCatProvider',
  validation: 'metrics.chartsParetoCatValidation',
  other: 'metrics.chartsParetoCatOther',
};

function formatParetoTooltipValue(
  name: string,
  value: number,
  labels: { countLabel: string; cumulativeLabel: string },
  formatNumber: (amount: number) => string,
  formatPercent: (amount: number) => string,
): string {
  if (name === 'cumulativePct') return `${labels.cumulativeLabel}: ${formatPercent(value / 100)}`;
  if (name === 'count') return `${labels.countLabel}: ${formatNumber(value)}`;
  return `${name}: ${formatNumber(value)}`;
}

export function MetricsParetoCard({ data }: { data: PublishFailuresCardData | undefined }): React.ReactElement {
  const { t } = useI18n();
  const { formatNumber, formatCompact, formatPercent } = useChartFormatters();
  const failures = data === undefined ? EMPTY_PUBLISH_FAILURES : data;
  const paretoData = failures.bars.map((bar) => ({
    label: bar.provider === null
      ? t('metrics.chartsParetoOther')
      : `${providerLabel(bar.provider)} · ${t(PARETO_CATEGORY_KEYS[bar.category])}`,
    count: bar.count,
    cumulativePct: bar.cumulativePct,
  }));
  const chartData = [...paretoData].reverse();
  const paretoConfig: ChartConfig = {
    count: { label: t('metrics.chartsParetoFailures'), color: 'var(--chart-1)' },
    cumulativePct: { label: t('metrics.chartsParetoCumulative'), color: 'var(--chart-2)' },
  };
  const crossing = paretoData.find((bar) => bar.cumulativePct >= 80);
  return (
    <Card as="section" padding="lg" aria-label={t('metrics.chartsParetoTitle')}>
      <SectionHeader
        size="card"
        title={t('metrics.chartsParetoTitle')}
        actions={
          <Tabs
            value={failures.period}
            onValueChange={(next) => {
              if (next === '7d' || next === '28d') failures.onPeriodChange(next);
            }}
          >
            <TabsList aria-label={t('metrics.chartsParetoPeriod')}>
              <TabsTrigger value="7d" aria-label={t('metrics.chartsParetoLast7d')}>7d</TabsTrigger>
              <TabsTrigger value="28d" aria-label={t('metrics.chartsParetoLast28d')}>28d</TabsTrigger>
            </TabsList>
          </Tabs>
        }
      />
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1" aria-label={t('metrics.chartsParetoTitle')}>
        <li className="flex items-center gap-1.5 text-xs text-ink-soft">
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: 'var(--chart-1)' }} />
          {t('metrics.chartsParetoFailures')}
        </li>
        <li className="flex items-center gap-1.5 text-xs text-ink-soft">
          <span aria-hidden="true" className="h-0 w-4 shrink-0 border-t-2 border-dashed" style={{ borderColor: 'var(--chart-2)' }} />
          {t('metrics.chartsParetoCumulative')}
        </li>
      </ul>
      <ul className="sr-only" aria-label={t('metrics.chartsParetoTitle')}>
        {paretoData.map((bar) => (
          <li key={bar.label}>
            {t('metrics.chartsParetoBarLine', {
              label: bar.label,
              count: formatNumber(bar.count),
              pct: formatPercent(bar.cumulativePct / 100),
            })}
          </li>
        ))}
      </ul>
      <ChartState isLoading={failures.isLoading} isError={failures.isError} isEmpty={paretoData.length === 0}>
        <ChartContainer config={paretoConfig} className="aspect-auto h-72 w-full">
          <ComposedChart data={chartData} layout="vertical" margin={{ left: 8, right: 16, top: 20, bottom: 28 }}>
            <CartesianGrid horizontal={false} />
            <XAxis
              xAxisId="count"
              type="number"
              tickLine={false}
              axisLine={false}
              tickFormatter={(value: number) => formatCompact(value)}
              label={{ value: t('metrics.chartsParetoFailures'), position: 'insideBottom', offset: -4 }}
            />
            <XAxis
              xAxisId="cumulative"
              type="number"
              orientation="top"
              domain={[0, 100]}
              tickLine={false}
              axisLine={false}
              tickFormatter={(value: number) => formatPercent(value / 100)}
              label={{ value: t('metrics.chartsParetoCumulative'), position: 'insideTop', offset: -4 }}
            />
            <YAxis
              type="category"
              dataKey="label"
              width={168}
              tickLine={false}
              axisLine={false}
              tickFormatter={(label: string) => (label.length > 28 ? `${label.slice(0, 27)}…` : label)}
            />
            <ChartTooltip cursor={{ fill: 'var(--color-count)', fillOpacity: 0.12 }} content={<ChartTooltipContent
              formatter={(value, name) => formatParetoTooltipValue(
                String(name),
                Number(value),
                { countLabel: t('metrics.chartsParetoFailures'), cumulativeLabel: t('metrics.chartsParetoCumulative') },
                formatNumber,
                formatPercent,
              )}
            />} />
            <ReferenceLine
              xAxisId="cumulative"
              x={80}
              stroke="var(--muted-text)"
              strokeDasharray="4 4"
              label={{ value: '80%', position: 'insideTopRight', fill: 'var(--muted-text)', fontSize: 11 }}
            />
            <Bar
              xAxisId="count"
              dataKey="count"
              fill="var(--color-count)"
              radius={[0, 4, 4, 0]}
              isAnimationActive={false}
              label={{
                position: 'right',
                fill: 'var(--ink)',
                fontSize: 12,
                formatter: (value: unknown) => formatBarEndValue(value, formatNumber),
              }}
            />
            <Line xAxisId="cumulative" type="monotone" dataKey="cumulativePct" stroke="var(--color-cumulativePct)" strokeWidth={2} dot={{ r: 2.5 }} isAnimationActive={false} />
          </ComposedChart>
        </ChartContainer>
      </ChartState>
      {crossing !== undefined && (
        <SectionCaption>{t('metrics.chartsParetoCrossing', { label: crossing.label })}</SectionCaption>
      )}
      {failures.truncated && (
        <SectionCaption>{t('metrics.chartsParetoTruncated')}</SectionCaption>
      )}
    </Card>
  );
}
