'use client';

import { useState } from 'react';
import type { MetricsWindow } from '@/lib/contracts/metrics';
import type { PostDailyMetric, PostMetricsWindow } from '@/lib/slot-detail';
import type { LiveCountView } from '@/lib/contracts/metrics';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { AccountCardData } from './account-cards';
import { MetricsRow } from '../../metrics/metrics-row';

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

const pillClassName = (selected: boolean): string =>
  cn(
    'flex h-9 items-center justify-center rounded-full text-[13px] font-bold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
    selected ? 'bg-[#38a8f8] text-black' : 'bg-muted text-primary hover:bg-sunken',
  );

const MetricsDayPills = ({
  windows,
  selected,
  onSelect,
}: {
  windows: readonly MetricsWindow[];
  selected: MetricsWindow;
  onSelect?: (window: MetricsWindow) => void;
}) => {
  const { t } = useI18n();
  return (
    <div
      className="grid grid-cols-3 gap-1.5"
      role={onSelect === undefined ? undefined : 'tablist'}
      aria-label={onSelect === undefined ? undefined : t('posts.metricsWindows')}
      aria-hidden={onSelect === undefined ? true : undefined}
    >
      {windows.map((window) =>
        onSelect === undefined ? (
          <span key={window} className={pillClassName(window === selected)}>
            {t(WINDOW_LABEL_KEY[window])}
          </span>
        ) : (
          <button
            key={window}
            type="button"
            role="tab"
            aria-selected={window === selected}
            onClick={() => onSelect(window)}
            className={pillClassName(window === selected)}
          >
            {t(WINDOW_LABEL_KEY[window])}
          </button>
        ),
      )}
    </div>
  );
};

const LiveCountList = ({
  live,
  accountName,
  formatNumber,
  formatDate,
}: {
  live: LiveCountView[];
  accountName: (accountId: string) => string | null;
  formatNumber: (value: number) => string;
  formatDate: (iso: string) => string;
}) => {
  const { t } = useI18n();
  if (live.length === 0) return null;
  return (
    <div className="mt-3">
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{t('posts.metricsLive')}</p>
      <ul className="mt-2 divide-y divide-line rounded-xl border border-input px-3.5">
        {live.map((entry) => (
          <li key={`${entry.provider}:${entry.externalId}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
            <span className="min-w-0">
              <span className="block font-semibold wrap-break-word text-primary">
                {accountName(entry.accountId) ?? PROVIDER_LABELS[entry.provider]}
              </span>
              <span className="block text-xs text-muted-foreground">
                {entry.fetchedAt === null ? t('posts.metricsLiveUnread') : t('posts.metricsLiveRead', { date: formatDate(entry.fetchedAt) })}
              </span>
            </span>
            <span className="shrink-0 text-right text-primary tabular-nums">
              <span className="block">{entry.views === null ? '—' : formatNumber(entry.views)}</span>
              {entry.viewsPerDay !== null && (
                <span className="block text-xs text-muted-foreground">
                  {t('posts.metricsLivePerDay', { count: formatNumber(entry.viewsPerDay) })}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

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
  const [selected, setSelected] = useState<MetricsWindow>('3d');
  const current = windows.find((window) => window.window === selected) ?? windows[0];
  if (current === undefined) return null;
  const accountName = (accountId: string): string | null =>
    accounts.find((account) => account.id === accountId)?.name ?? null;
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
  return (
    <section aria-label={t('posts.metricsTitle')} className="mt-6">
      <h2 className="text-xs font-semibold text-muted-foreground">{t('posts.metricsTitle')}</h2>
      <LiveCountList live={live} accountName={accountName} formatNumber={formatNumber} formatDate={formatDate} />
      <div className="mt-3">
        <MetricsDayPills
          windows={windows.map((window) => window.window)}
          selected={current.window}
          onSelect={setSelected}
        />
      </div>
      {!anyCollected && chartPoints.length === 0 && (
        <div className="mt-3 rounded-xl bg-secondary px-3.5 py-2.5 text-sm text-primary">
          {scopeMissing && <p>{t('posts.metricsScopeMissing')}</p>}
          <p>{dueText}</p>
        </div>
      )}
      {chartPoints.length > 0 ? (
        <div className="mt-3">
          <div className="flex items-center justify-end gap-3 text-xs">
            <span className="font-semibold text-muted-foreground tabular-nums">{formatNumber(maxViews)}</span>
          </div>
          <svg
            role="img"
            aria-label={chartLabel}
            viewBox="0 0 320 120"
            className="mt-2 h-28 w-full"
            preserveAspectRatio="none"
          >
            {chartPoints.map((point, index) => {
              const slotWidth = 320 / chartPoints.length;
              const barWidth = Math.max(4, slotWidth * 0.62);
              const barHeight = Math.max(3, (point.views / maxViews) * 104);
              return (
                <rect
                  key={point.date}
                  x={index * slotWidth + (slotWidth - barWidth) / 2}
                  y={112 - barHeight}
                  width={barWidth}
                  height={barHeight}
                  rx="3"
                  className="fill-[#38a8f8]"
                >
                  <title>{`${formatChartDate(point.date)}: ${formatNumber(point.views)}`}</title>
                </rect>
              );
            })}
          </svg>
          <div className="flex text-xs text-muted-foreground" aria-hidden>
            {chartPoints.map((point) => (
              <span key={point.date} className="flex-1 text-center">
                {new Intl.DateTimeFormat(locale, { weekday: 'narrow' }).format(new Date(`${point.date}T12:00:00.000Z`))}
              </span>
            ))}
          </div>
          <p className="mt-2 text-sm font-bold text-primary">
            {t('posts.metricsTotalViews', { count: new Intl.NumberFormat(locale).format(chartPoints.reduce((sum, point) => sum + point.views, 0)) })}
          </p>
        </div>
      ) : (
        anyCollected && (
          <p className="mt-3 rounded-xl bg-secondary px-3.5 py-2.5 text-sm text-primary">
            {t('posts.metricsChartEmpty')}
          </p>
        )
      )}
      {showDaily && chartPoints.length === 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t('posts.metricsDaily')}
          </p>
          <ul className="mt-2 divide-y divide-line rounded-xl border border-input px-3.5">
            {latestDaily.map((entry) => (
              <li key={`${entry.provider}:${entry.externalId}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span className="min-w-0 font-semibold wrap-break-word text-primary">{PROVIDER_LABELS[entry.provider]}</span>
                <span className="shrink-0 text-primary tabular-nums">
                  {entry.views === null ? '—' : formatNumber(entry.views)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {current.entries.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-xl border border-input px-3.5">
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
    </section>
  );
}
