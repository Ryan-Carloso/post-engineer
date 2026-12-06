'use client';

import { useState } from 'react';
import type { MetricsWindow } from '@/lib/contracts/metrics';
import type { PostMetricsWindow } from '@/lib/slot-detail';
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

export function PostMetricsSection({
  windows,
  accounts,
}: {
  windows: PostMetricsWindow[];
  accounts: AccountCardData[];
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
      {current.entries.length === 0 || !anyCollected ? (
        <p className="mt-3 rounded-xl bg-secondary px-3.5 py-2.5 text-sm text-primary">
          {t(scopeMissing ? 'posts.metricsScopeMissing' : 'posts.metricsNotCollected')}
        </p>
      ) : (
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
