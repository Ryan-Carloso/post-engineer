'use client';

import type { MetricsWindow } from '@/lib/contracts/metrics';
import type { PostDailyMetric, PostMetricsWindow } from '@/lib/slot-detail';
import type { LiveCountView } from '@/lib/contracts/metrics';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import type { AccountCardData } from './account-cards';
import { hasLiveViews } from './post-stats';
import { MetricsRow } from '../../metrics/metrics-row';
import { LiveCountList } from '../../metrics/live-count-list';
import { Card } from '@/components/ui/card';
import { SectionHeader } from '@/components/ui/section-header';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { SectionLabel } from '@/components/ui/section-label';
import { useUrlState } from '@/hooks/use-url-state';

const WINDOW_LABEL_KEY = {
  '3d': 'posts.metricsRange3d',
  '7d': 'posts.metricsRange7d',
  '28d': 'posts.metricsRange28d',
} as const;

interface DailyChartPoint {
  date: string;
  views: number;
}

function rangeDays(window: MetricsWindow): number {
  if (window === '3d') return 3;
  if (window === '7d') return 7;
  return 28;
}

function dailyChartPoints(daily: PostDailyMetric[], days: number): DailyChartPoint[] {
  const byDate = new Map<string, number>();
  for (const entry of daily) {
    if (entry.views === null) continue;
    const date = entry.snapshotDate ?? entry.collectedAt.slice(0, 10);
    if (Number.isNaN(Date.parse(`${date}T12:00:00.000Z`))) continue;
    byDate.set(date, (byDate.get(date) ?? 0) + entry.views);
  }
  const points = [...byDate.entries()]
    .map(([date, views]) => ({ date, views }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const latest = points.at(-1);
  if (latest === undefined) return [];
  const cutoff = Date.parse(`${latest.date}T12:00:00.000Z`) - (days - 1) * 24 * 60 * 60 * 1000;
  return points.filter((point) => Date.parse(`${point.date}T12:00:00.000Z`) >= cutoff);
}

function latestDailyMetrics(daily: PostDailyMetric[]): PostDailyMetric[] {
  const latest = new Map<string, PostDailyMetric>();
  const sorted = [...daily].sort((a, b) => b.collectedAt.localeCompare(a.collectedAt));
  for (const entry of sorted) {
    const key = `${entry.provider}:${entry.externalId}`;
    if (!latest.has(key)) latest.set(key, entry);
  }
  return [...latest.values()];
}

const EMPTY_DAILY: PostDailyMetric[] = [];
const EMPTY_LIVE: LiveCountView[] = [];

const MAX_CHART_LABELS = 7;

const WINDOW_HOURS: Record<MetricsWindow, number> = {
  '3d': 72,
  '7d': 168,
  '28d': 672,
};

export function PostMetricsSection({
  windows,
  accounts,
  publishedAt = null,
  daily = EMPTY_DAILY,
  live = EMPTY_LIVE,
}: {
  windows: PostMetricsWindow[];
  accounts: AccountCardData[];
  publishedAt?: string | null;
  daily?: PostDailyMetric[];
  live?: LiveCountView[];
}): React.JSX.Element | null {
  const { t, locale } = useI18n();
  const url = useUrlState();
  const selectedParam = url.get('metricsWindow');
  const selected: MetricsWindow = selectedParam === '7d' || selectedParam === '28d' ? selectedParam : '3d';
  const current = windows.find((window) => window.window === selected) ?? windows[0];
  if (current === undefined) return null;
  const accountName = (accountId: string): string | null =>
    accounts.find((account) => account.id === accountId)?.name ?? null;
  const liveLabel = (entry: LiveCountView): string => {
    const name = accountName(entry.accountId);
    if (name === null) return PROVIDER_LABELS[entry.provider];
    const shared = live.some((other) => other.accountId !== entry.accountId && accountName(other.accountId) === name);
    return shared ? `${name}, ${PROVIDER_LABELS[entry.provider]}` : name;
  };
  const anyCollected = current.entries.some((entry) => entry.collected);
  const scopeMissing = current.entries.some(
    (entry) => entry.provider === 'youtube' && entry.analyticsStatus === 'scope_missing',
  );
  const formatNumber = (value: number): string =>
    new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  const formatDate = (iso: string): string =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  const publishedMs = publishedAt === null ? Number.NaN : Date.parse(publishedAt);
  const dueText = Number.isNaN(publishedMs)
    ? t('posts.metricsDueUnknown')
    : t('posts.metricsDue', {
      date: formatDate(new Date(publishedMs + WINDOW_HOURS[current.window] * 60 * 60 * 1000).toISOString()),
    });
  const chartPoints = dailyChartPoints(daily, rangeDays(current.window));
  const latestDaily = latestDailyMetrics(daily);
  const showDaily = !anyCollected && latestDaily.length > 0;
  const maxViews = Math.max(1, ...chartPoints.map((point) => point.views));
  const chartLabel = t('posts.metricsChartViews', { range: t(WINDOW_LABEL_KEY[current.window]) });
  const formatChartDate = (date: string): string =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(`${date}T12:00:00.000Z`));
  const showLive = live.length > 1 || (live.length === 1 && !hasLiveViews(live));
  const labelEvery = Math.ceil(chartPoints.length / MAX_CHART_LABELS);
  const formatAxisDate = (date: string): string =>
    new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(`${date}T12:00:00.000Z`));
  return (
    <section aria-label={t('posts.metricsTitle')}>
      <SectionHeader
        title={t('posts.metricsTitle')}
        actions={(
          <SegmentedControl
            tabs
            label={t('posts.metricsWindows')}
            options={windows.map((window) => ({ value: window.window, label: t(WINDOW_LABEL_KEY[window.window]) }))}
            value={current.window}
            onChange={(window) => url.setParam('metricsWindow', window)}
          />
        )}
      />
      <Card padding="none" variant="clipped" className="mt-3 divide-y divide-line">
        {!anyCollected && chartPoints.length === 0 && (
          <div className="space-y-1 px-5 py-8 text-center text-sm text-muted-text">
            {scopeMissing && <p>{t('posts.metricsScopeMissing')}</p>}
            <p>{dueText}</p>
          </div>
        )}
        {chartPoints.length > 0 && (
          <div className="p-4 sm:p-5">
            <p className="text-sm font-semibold text-ink tabular-nums">
              {t('posts.metricsTotalViews', { count: new Intl.NumberFormat(locale).format(chartPoints.reduce((sum, point) => sum + point.views, 0)) })}
            </p>
            <div className="mt-4 flex text-xs font-medium text-ink-soft tabular-nums" aria-hidden>
              {chartPoints.map((point, index) => (
                <span key={point.date} className="min-w-0 flex-1 text-center">
                  {index % labelEvery === 0 ? formatNumber(point.views) : null}
                </span>
              ))}
            </div>
            <svg
              role="img"
              aria-label={chartLabel}
              viewBox="0 0 640 112"
              className="mt-1.5 h-28 w-full border-b border-line"
              preserveAspectRatio="none"
            >
              {chartPoints.map((point, index) => {
                const slotWidth = 640 / chartPoints.length;
                const barWidth = Math.min(48, slotWidth * 0.62);
                const barHeight = Math.max(2, (point.views / maxViews) * 112);
                return (
                  <rect
                    key={point.date}
                    x={index * slotWidth + (slotWidth - barWidth) / 2}
                    y={112 - barHeight}
                    width={barWidth}
                    height={barHeight}
                    className="fill-chart-1"
                  >
                    <title>{`${formatChartDate(point.date)}: ${formatNumber(point.views)}`}</title>
                  </rect>
                );
              })}
            </svg>
            <div className="mt-2 flex text-xs text-muted-text" aria-hidden>
              {chartPoints.map((point, index) => (
                <span key={point.date} className="flex min-w-0 flex-1 justify-center whitespace-nowrap">
                  {index % labelEvery === 0 ? formatAxisDate(point.date) : null}
                </span>
              ))}
            </div>
          </div>
        )}
        {chartPoints.length === 0 && anyCollected && (
          <p className="px-5 py-8 text-center text-sm text-muted-text">{t('posts.metricsChartEmpty')}</p>
        )}
        {showDaily && chartPoints.length === 0 && (
          <div className="p-4 sm:px-5">
            <SectionLabel>{t('posts.metricsDaily')}</SectionLabel>
            <ul className="mt-1 divide-y divide-line">
              {latestDaily.map((entry) => (
                <li key={`${entry.provider}:${entry.externalId}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0 font-medium wrap-break-word text-ink">{PROVIDER_LABELS[entry.provider]}</span>
                  <span className="shrink-0 text-ink tabular-nums">
                    {entry.views === null ? '—' : formatNumber(entry.views)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {current.entries.length > 0 && (
          <ul className="divide-y divide-line px-4 sm:px-5">
            {current.entries.map((entry) => (
              <MetricsRow
                key={`${entry.provider}:${entry.accountId}:${entry.externalId}`}
                row={entry}
                title={accountName(entry.accountId) ?? PROVIDER_LABELS[entry.provider]}
                subtitle={PROVIDER_LABELS[entry.provider]}
                formatNumber={formatNumber}
                formatDate={formatDate}
              />
            ))}
          </ul>
        )}
        {showLive && (
          <div className="p-4 sm:px-5">
            <SectionLabel>{t('posts.metricsLive')}</SectionLabel>
            <LiveCountList
              className="mt-1"
              live={live}
              label={liveLabel}
              formatNumber={formatNumber}
              formatDate={formatDate}
              unreadLabel={t('posts.metricsLiveUnread')}
              readLabel={(date) => t('posts.metricsLiveRead', { date })}
              perDayLabel={(count) => t('posts.metricsLivePerDay', { count })}
              missingViewsLabel="—"
            />
          </div>
        )}
      </Card>
    </section>
  );
}
