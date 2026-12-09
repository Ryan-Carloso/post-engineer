'use client';

import { useState } from 'react';
import type { MetricsWindow } from '@/lib/contracts/metrics';
import type { PostDailyMetric, PostMetricsWindow } from '@/lib/slot-detail';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import type { AccountCardData } from './account-cards';
import { MetricsRow } from '../../metrics/metrics-row';

const WINDOW_LABEL_KEY = {
  '24h': 'metrics.window24h',
  '7d': 'metrics.window7d',
  '28d': 'metrics.window28d',
} as const;

const EMPTY_DAILY: PostDailyMetric[] = [];

const WINDOW_HOURS: Record<MetricsWindow, number> = {
  '24h': 24,
  '7d': 168,
  '28d': 672,
};

export function PostMetricsSection({
  windows,
  accounts,
  publishedAt = null,
  daily = EMPTY_DAILY,
}: {
  windows: PostMetricsWindow[];
  accounts: AccountCardData[];
  publishedAt?: string | null;
  daily?: PostDailyMetric[];
}): React.JSX.Element | null {
  const { t, locale } = useI18n();
  const [selected, setSelected] = useState<MetricsWindow>('24h');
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
  const showDaily = !anyCollected && daily.length > 0;
  return (
    <section aria-label={t('posts.metricsTitle')} className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-primary">{t('posts.metricsTitle')}</h2>
        <div className="flex gap-1" role="tablist" aria-label={t('posts.metricsWindows')}>
          {windows.map((window) => (
            <button
              key={window.window}
              type="button"
              role="tab"
              aria-selected={window.window === current.window}
              onClick={() => setSelected(window.window)}
              className={cn(
                'rounded-full px-3 py-1 text-xs font-semibold',
                window.window === current.window
                  ? 'bg-primary text-primary-foreground'
                  : 'border border-input bg-card text-primary',
              )}
            >
              {t(WINDOW_LABEL_KEY[window.window])}
            </button>
          ))}
        </div>
      </div>
      {!anyCollected && (
        <div className="mt-3 rounded-xl bg-secondary px-3.5 py-2.5 text-sm text-primary">
          {scopeMissing && <p>{t('posts.metricsScopeMissing')}</p>}
          <p>{dueText}</p>
        </div>
      )}
      {showDaily && (
        <div className="mt-3">
          <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t('posts.metricsDaily')}
          </p>
          <ul className="mt-2 divide-y divide-line rounded-xl border border-input px-3.5">
            {daily.map((entry) => (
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
