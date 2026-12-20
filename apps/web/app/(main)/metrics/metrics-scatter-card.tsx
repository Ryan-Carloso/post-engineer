'use client';

import { useMemo } from 'react';
import { CartesianGrid, ReferenceLine, Scatter, ScatterChart, XAxis, YAxis, ZAxis } from 'recharts';
import { ChartContainer, ChartTooltip, type ChartConfig } from '@/components/ui/chart';
import { useI18n } from '@/lib/i18n/provider';
import { Card } from '@/components/ui/card';
import { SectionCaption, SectionHeader } from '@/components/ui/section-header';
import { METRICS_ROW_LIMIT, type MetricsRowView } from '@/lib/metrics/metrics-query';
import { scatterViewsEngagement, type ScatterPoint } from '@/lib/metrics/metrics-chart-data';
import { SOCIAL_PROVIDERS } from '@/lib/providers/registry';
import { ChartState, TruncatedCaption, providerLabel, useChartFormatters } from './metrics-charts-shared';

export function withoutScatterDataKey(count: number): 'metrics.chartsWithoutScatterDataOne' | 'metrics.chartsWithoutScatterData' {
  return count === 1 ? 'metrics.chartsWithoutScatterDataOne' : 'metrics.chartsWithoutScatterData';
}

const SCATTER_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'] as const;
const SCATTER_SHAPES = ['circle', 'diamond', 'triangle', 'square', 'star', 'wye'] as const;
type ScatterShape = (typeof SCATTER_SHAPES)[number];

const SHAPE_SWATCH_CLASS: Record<ScatterShape, string> = {
  circle: 'rounded-full',
  diamond: 'rotate-45 rounded-[2px]',
  triangle: 'rounded-none [clip-path:polygon(50%_0,100%_100%,0_100%)]',
  square: 'rounded-[2px]',
  star: 'rounded-none [clip-path:polygon(50%_0,100%_35%,79%_100%,21%_100%,0_35%)]',
  wye: 'rounded-none [clip-path:polygon(50%_100%,0_0,100%_0)]',
};

const UNKNOWN_PROVIDER_INDEX_BASE = 11;

function stableProviderIndex(provider: string): number {
  const known = (SOCIAL_PROVIDERS as readonly string[]).indexOf(provider);
  if (known >= 0) return known;
  let hash = 0;
  for (const char of provider) hash = (hash * 31 + char.charCodeAt(0)) % 997;
  return UNKNOWN_PROVIDER_INDEX_BASE + hash;
}

function scatterProviderStyle(provider: string): { color: string; shape: ScatterShape } {
  const index = stableProviderIndex(provider);
  const color = SCATTER_COLORS[index % SCATTER_COLORS.length];
  const shape = SCATTER_SHAPES[Math.floor(index / SCATTER_COLORS.length) % SCATTER_SHAPES.length];
  return { color: color === undefined ? SCATTER_COLORS[0] : color, shape: shape === undefined ? SCATTER_SHAPES[0] : shape };
}

interface ScatterTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: ScatterPoint }>;
  rowTitle: (row: MetricsRowView) => string;
  networkLabel: string;
  viewsLabel: string;
  engagementLabel: string;
  rateLabel: string;
  formatNumber: (value: number) => string;
  formatPercent: (value: number) => string;
}

export function ScatterTooltip({ active, payload, rowTitle, networkLabel, viewsLabel, engagementLabel, rateLabel, formatNumber, formatPercent }: ScatterTooltipProps): React.ReactElement | null {
  const point = payload?.[0]?.payload;
  if (!active || point === undefined) return null;
  const rows: Array<[string, string]> = [
    [networkLabel, providerLabel(point.provider)],
    [viewsLabel, formatNumber(point.views)],
    [engagementLabel, formatNumber(point.engagement)],
    [rateLabel, formatPercent(point.engagementRate)],
  ];
  return (
    <div className="grid max-w-56 min-w-32 items-start gap-1.5 rounded-lg border border-border/50 bg-background px-2.5 py-1.5 text-xs shadow-xl">
      <p className="font-medium wrap-break-word text-foreground">{rowTitle(point.row)}</p>
      {rows.map(([label, value]) => (
        <p key={label} className="flex items-center justify-between gap-4 leading-none">
          <span className="text-muted-foreground">{label}</span>
          <span className="font-mono font-medium text-foreground tabular-nums">{value}</span>
        </p>
      ))}
    </div>
  );
}

interface MetricsScatterCardProps {
  rows: MetricsRowView[];
  isLoading: boolean;
  isError: boolean;
  truncated: boolean;
  rowTitle: (row: MetricsRowView) => string;
  onSelectRow: (row: MetricsRowView) => void;
}

export function MetricsScatterCard({ rows, isLoading, isError, truncated, rowTitle, onSelectRow }: MetricsScatterCardProps): React.ReactElement {
  const { t } = useI18n();
  const { formatNumber, formatCompact, formatPercent } = useChartFormatters();
  const scatter = useMemo(() => scatterViewsEngagement(rows), [rows]);
  const scatterConfig: ChartConfig = Object.fromEntries(
    scatter.byProvider.map((group) => [
      group.provider,
      { label: providerLabel(group.provider), color: scatterProviderStyle(group.provider).color },
    ]),
  );
  const medianViews = scatter.medianViews;
  const medianRate = scatter.medianEngagementRate;
  return (
    <Card as="section" padding="lg" aria-label={t('metrics.chartsScatterTitle')}>
      <SectionHeader size="card" title={t('metrics.chartsScatterTitle')} />
      <ChartState isLoading={isLoading} isError={isError} isEmpty={scatter.points.length === 0}>
        <>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1" aria-label={t('metrics.chartsByNetwork')}>
            {scatter.byProvider.map((group) => {
              const style = scatterProviderStyle(group.provider);
              return (
                <li key={group.provider} className="flex items-center gap-1.5 text-xs text-ink-soft">
                  <span
                    aria-hidden="true"
                    className={`size-2.5 shrink-0 ${SHAPE_SWATCH_CLASS[style.shape]}`}
                    style={{ backgroundColor: style.color }}
                  />
                  {providerLabel(group.provider)}
                </li>
              );
            })}
          </ul>
          <ChartContainer config={scatterConfig} className="aspect-auto h-72 w-full">
            <ScatterChart margin={{ left: 8, right: 12, top: 8, bottom: 28 }}>
              <CartesianGrid />
              <XAxis
                type="number"
                dataKey="views"
                scale="log"
                domain={[1, 'auto']}
                tickLine={false}
                axisLine={false}
                tickFormatter={(value: number) => formatCompact(value)}
                label={{ value: t('metrics.chartsMetricViews'), position: 'insideBottom', offset: -4 }}
              />
              <YAxis
                type="number"
                dataKey="engagementRate"
                width={72}
                tickLine={false}
                axisLine={false}
                tickFormatter={(value: number) => formatPercent(value)}
                label={{ value: t('metrics.chartsEngagementRate'), angle: -90, position: 'insideLeft' }}
              />
              <ZAxis type="number" dataKey="engagementRate" range={[64, 64]} />
              <ChartTooltip content={<ScatterTooltip
                rowTitle={rowTitle}
                networkLabel={t('metrics.chartsNetwork')}
                viewsLabel={t('metrics.chartsMetricViews')}
                engagementLabel={t('metrics.chartsMetricEngagement')}
                rateLabel={t('metrics.chartsEngagementRate')}
                formatNumber={formatNumber}
                formatPercent={formatPercent}
              />} />
              {medianViews !== null && (
                <ReferenceLine
                  x={medianViews}
                  stroke="var(--muted-text)"
                  strokeDasharray="4 4"
                  label={{ value: formatCompact(medianViews), position: 'insideTopRight', fill: 'var(--muted-text)', fontSize: 11 }}
                />
              )}
              {medianRate !== null && (
                <ReferenceLine
                  y={medianRate}
                  stroke="var(--muted-text)"
                  strokeDasharray="4 4"
                  label={{ value: formatPercent(medianRate), position: 'insideTopLeft', fill: 'var(--muted-text)', fontSize: 11 }}
                />
              )}
              {scatter.byProvider.map((group) => {
                const style = scatterProviderStyle(group.provider);
                return (
                  <Scatter
                    key={group.provider}
                    name={providerLabel(group.provider)}
                    data={group.points}
                    fill={style.color}
                    fillOpacity={0.9}
                    stroke="var(--card)"
                    strokeWidth={1}
                    shape={style.shape}
                    isAnimationActive={false}
                    className="cursor-pointer"
                    onClick={(_data: unknown, pointIndex: number) => {
                      const selected = group.points[pointIndex];
                      if (selected !== undefined) onSelectRow(selected.row);
                    }}
                  />
                );
              })}
            </ScatterChart>
          </ChartContainer>
        </>
      </ChartState>
      {scatter.excluded > 0 && (
        <SectionCaption>{t(withoutScatterDataKey(scatter.excluded), { count: scatter.excluded })}</SectionCaption>
      )}
      {medianViews !== null && medianRate !== null && (
        <SectionCaption>
          {t('metrics.chartsScatterMedians', { views: formatCompact(medianViews), rate: formatPercent(medianRate) })}
        </SectionCaption>
      )}
      <TruncatedCaption truncated={truncated} limit={METRICS_ROW_LIMIT} />
    </Card>
  );
}
