'use client';

import { useI18n } from '@/lib/i18n/provider';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { Card } from '@/components/ui/card';
import { SectionCaption } from '@/components/ui/section-header';
import { LiveCountRow } from '@/components/ui/live-count-row';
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
    <Card as="section" padding="lg" aria-label={t('metrics.liveTitle')}>
      <h2 className="text-lg font-semibold tracking-[-0.02em] text-ink">{t('metrics.liveTitle')}</h2>
      <SectionCaption>{t('metrics.liveCaption')}</SectionCaption>
      <ul className="mt-3 divide-y divide-hairline">
        {shown.map((entry) => (
          <LiveCountRow
            key={`${entry.postId}:${entry.provider}:${entry.externalId}`}
            label={`${PROVIDER_LABELS[entry.provider]} · ${accountLabel(entry.accountId)}`}
            subLabel={entry.fetchedAt === null ? t('metrics.liveUnread') : t('metrics.liveRead', { date: formatDateTime(entry.fetchedAt) })}
            viewsText={entry.views === null ? t('metrics.notReported') : formatNumber(entry.views)}
            perDayText={entry.viewsPerDay !== null ? t('metrics.livePerDay', { count: formatNumber(entry.viewsPerDay) }) : null}
          />
        ))}
      </ul>
    </Card>
  );
}
