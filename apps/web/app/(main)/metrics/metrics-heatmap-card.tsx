'use client';

import { Fragment, useMemo } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { Card } from '@/components/ui/card';
import { SectionCaption, SectionHeader } from '@/components/ui/section-header';
import { METRICS_ROW_LIMIT, type MetricsRowView } from '@/lib/metrics/metrics-query';
import {
  HEATMAP_BANDS,
  heatmapLevel,
  medianHeatmapByPublishTime,
  type ChartMetric,
} from '@/lib/metrics/metrics-chart-data';
import {
  ChartState,
  METRIC_LABEL_KEYS,
  TruncatedCaption,
  useChartFormatters,
  withoutMetricKey,
  withoutPublishDateKey,
} from './metrics-charts-shared';

export function heatmapCellKey(count: number): 'metrics.chartsHeatmapCellOne' | 'metrics.chartsHeatmapCell' {
  return count === 1 ? 'metrics.chartsHeatmapCellOne' : 'metrics.chartsHeatmapCell';
}

function heatCellClass(level: number): string {
  if (level < 0) return 'flex min-h-9 flex-col items-center justify-center rounded-md border border-dashed border-line bg-surface px-0.5 py-1 text-center text-muted-text';
  if (level === 3) return 'flex min-h-9 flex-col items-center justify-center rounded-md px-0.5 py-1 text-center text-ink dark:text-[var(--background)]';
  return 'flex min-h-9 flex-col items-center justify-center rounded-md px-0.5 py-1 text-center text-ink';
}

const HEATMAP_LEVEL_TINTS = [16, 34, 52, 72, 100] as const;
const HEATMAP_WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

interface MetricsHeatmapCardProps {
  rows: MetricsRowView[];
  metric: ChartMetric;
  isLoading: boolean;
  isError: boolean;
  truncated: boolean;
}

export function MetricsHeatmapCard({ rows, metric, isLoading, isError, truncated }: MetricsHeatmapCardProps): React.ReactElement {
  const { t, locale } = useI18n();
  const { formatNumber, formatCompact } = useChartFormatters();
  const numberLocale = locale === 'pt' ? 'pt-BR' : 'en-US';
  const heatmap = useMemo(() => medianHeatmapByPublishTime(rows, metric), [rows, metric]);
  const heatmapCellBySlot = useMemo(
    () => new Map(heatmap.cells.map((cell) => [`${cell.weekday}:${cell.band}`, cell])),
    [heatmap],
  );
  const weekdayLabel = (weekday: number): string =>
    new Date(2024, 0, 7 + weekday).toLocaleDateString(numberLocale, { weekday: 'short' });
  const bandLabel = (band: number): string =>
    `${String(band * 3).padStart(2, '0')}–${String(band * 3 + 3).padStart(2, '0')}`;
  const metricLabel = t(METRIC_LABEL_KEYS[metric]);
  return (
    <Card as="section" padding="lg" aria-label={t('metrics.chartsHeatmapTitle')}>
      <SectionHeader
        size="card"
        title={t('metrics.chartsHeatmapTitle')}
        description={t('metrics.chartsHeatmapMetric', { metric: metricLabel })}
      />
      <ChartState isLoading={isLoading} isError={isError} isEmpty={heatmap.maxMedian === null}>
        <>
          <div className="mt-3 overflow-x-auto">
            <div
              data-testid="heatmap-grid"
              className="grid min-w-98 items-stretch gap-1"
              style={{ gridTemplateColumns: `2.5rem repeat(${HEATMAP_BANDS}, minmax(2.75rem, 1fr))` }}
            >
              <span aria-hidden="true" />
              {Array.from({ length: HEATMAP_BANDS }, (_, band) => (
                <span key={band} className="pb-0.5 text-center text-[10px] font-medium whitespace-nowrap text-muted-text tabular-nums">
                  {bandLabel(band)}
                </span>
              ))}
              {HEATMAP_WEEKDAY_ORDER.map((weekday) => (
                <Fragment key={weekday}>
                  <span className="flex items-center text-[11px] font-medium whitespace-nowrap text-ink-soft">
                    {weekdayLabel(weekday)}
                  </span>
                  {Array.from({ length: HEATMAP_BANDS }, (_, band) => {
                    const cell = heatmapCellBySlot.get(`${weekday}:${band}`);
                    const level = cell === undefined ? -1 : heatmapLevel(cell.median, heatmap.minMedian, heatmap.maxMedian);
                    const label = cell === undefined || cell.median === null
                      ? t('metrics.chartsHeatmapCellEmpty', { weekday: weekdayLabel(weekday), band: bandLabel(band) })
                      : t(heatmapCellKey(cell.count), {
                        weekday: weekdayLabel(weekday),
                        band: bandLabel(band),
                        median: formatNumber(cell.median),
                        metric: metricLabel,
                        count: cell.count,
                      });
                    const cellClass = heatCellClass(level);
                    return (
                      <div
                        key={`${weekday}:${band}`}
                        data-testid="heatmap-cell"
                        data-weekday={weekday}
                        data-band={band}
                        data-count={cell === undefined ? 0 : cell.count}
                        data-median={cell === undefined || cell.median === null ? '' : cell.median}
                        data-level={level}
                        title={label}
                        aria-label={label}
                        role="img"
                        className={cellClass}
                        style={
                          level < 0
                            ? undefined
                            : {
                              backgroundColor: `color-mix(in srgb, var(--chart-1) ${HEATMAP_LEVEL_TINTS[level]}%, transparent)`,
                              ...(level === 4 ? { color: 'var(--background)' } : {}),
                            }
                        }
                      >
                        <span className="text-[11px] leading-tight font-semibold tabular-nums">
                          {cell === undefined || cell.median === null ? '—' : formatCompact(cell.median)}
                        </span>
                        {cell !== undefined && cell.count > 0 && (
                          <span className="hidden text-[9px] leading-tight tabular-nums sm:block">n={cell.count}</span>
                        )}
                      </div>
                    );
                  })}
                </Fragment>
              ))}
            </div>
          </div>
          <ul className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5" aria-label={t('metrics.chartsHeatmapTitle')}>
            <li className="flex items-center gap-1.5 text-xs text-muted-text">
              <span>{t('metrics.chartsHeatmapLower')}</span>
              <span className="font-mono tabular-nums">{heatmap.minMedian === null ? '' : formatCompact(heatmap.minMedian)}</span>
            </li>
            {HEATMAP_LEVEL_TINTS.map((tint) => (
              <li
                key={tint}
                aria-hidden="true"
                className="size-3 shrink-0 rounded-sm border border-line"
                style={{ backgroundColor: `color-mix(in srgb, var(--chart-1) ${tint}%, transparent)` }}
              />
            ))}
            <li className="flex items-center gap-1.5 text-xs text-muted-text">
              <span>{t('metrics.chartsHeatmapHigher')}</span>
              <span className="font-mono tabular-nums">{heatmap.maxMedian === null ? '' : formatCompact(heatmap.maxMedian)}</span>
            </li>
            <li className="flex items-center gap-1.5 text-xs text-muted-text">
              <span aria-hidden="true" className="size-3 shrink-0 rounded-sm border border-dashed border-line bg-surface" />
              {t('metrics.chartsHeatmapNoPosts')}
            </li>
          </ul>
        </>
      </ChartState>
      {heatmap.withoutPublishDate > 0 && (
        <SectionCaption>{t(withoutPublishDateKey(heatmap.withoutPublishDate), { count: heatmap.withoutPublishDate })}</SectionCaption>
      )}
      {heatmap.withoutMetricValue > 0 && (
        <SectionCaption>
          {t(withoutMetricKey(heatmap.withoutMetricValue), { count: heatmap.withoutMetricValue, metric: metricLabel.toLowerCase() })}
        </SectionCaption>
      )}
      <TruncatedCaption truncated={truncated} limit={METRICS_ROW_LIMIT} />
    </Card>
  );
}
