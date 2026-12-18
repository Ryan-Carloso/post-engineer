'use client';

import { useI18n } from '@/lib/i18n/provider';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { CARD_CLASS } from '@/components/ui/stat-tile';
import { SectionCaption } from '@/components/ui/section-header';
import { cn } from '@/lib/utils';
import type { LiveCountView } from '@/lib/metrics/metrics-query';

const LIVE_SHOWN = 10;

function byViews(a: LiveCountView, b: LiveCountView): number {
  return (b.views ?? -1) - (a.views ?? -1) || a.postId.localeCompare(b.postId);
}

export function MetricsLiveCard({
  live,
  accountLabel,
  formatNumber,
  formatDateTime,
}: {
  live: readonly LiveCountView[];
  accountLabel: (id: string) => string;
  formatNumber: (value: number) => string;
  formatDateTime: (iso: string) => string;
}): React.ReactElement | null {
  const { t } = useI18n();
  if (live.length === 0) return null;
  const shown = [...live].sort(byViews).slice(0, LIVE_SHOWN);
  return (
    <section className={cn(CARD_CLASS, 'p-4 lg:p-6')} aria-label={t('metrics.liveTitle')}>
      <h2 className="text-lg font-semibold tracking-[-0.02em] text-ink">{t('metrics.liveTitle')}</h2>
      <SectionCaption>{t('metrics.liveCaption')}</SectionCaption>
      <ul className="mt-3 divide-y divide-hairline">
        {shown.map((entry) => (
          <li key={`${entry.postId}:${entry.provider}:${entry.externalId}`} className="flex items-center justify-between gap-3 py-2.5 text-sm">
            <span className="min-w-0">
              <span className="block font-semibold wrap-break-word text-ink">
                {`${PROVIDER_LABELS[entry.provider]} · ${accountLabel(entry.accountId)}`}
              </span>
              <span className="block text-xs text-muted-text">
                {entry.fetchedAt === null
                  ? t('metrics.liveUnread')
                  : t('metrics.liveRead', { date: formatDateTime(entry.fetchedAt) })}
              </span>
            </span>
            <span className="shrink-0 text-right tabular-nums text-ink">
              <span className="block">{entry.views === null ? t('metrics.notReported') : formatNumber(entry.views)}</span>
              {entry.viewsPerDay !== null && (
                <span className="block text-xs text-muted-text">
                  {t('metrics.livePerDay', { count: formatNumber(entry.viewsPerDay) })}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
