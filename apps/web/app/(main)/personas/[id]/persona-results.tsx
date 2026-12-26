'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { ProviderIcon } from '@/components/provider-icon';
import { RollingNumber } from '@/components/motion/rolling-number';
import { useI18n } from '@/lib/i18n/provider';
import { LANGUAGE_TAGS } from '@/lib/relative-time';
import { useScheduleRangeQuery } from '@/lib/schedule-range';
import { sortByViews, summarize, useMetricsQuery } from '@/lib/metrics/metrics-dashboard';
import { useLast24hQuery } from '@/lib/metrics/last-24h-query';
import type { MetricsRowView } from '@/lib/metrics/metrics-query';

const TOP_POSTS = 5;
const TITLE_LOOKBACK_DAYS = 45;

function Figure({ label, value }: { label: string; value: number }) {
  const { locale } = useI18n();
  return (
    <div>
      <dd className="text-3xl font-semibold tracking-tight text-ink tabular-nums sm:text-5xl">
        <RollingNumber value={value.toLocaleString(LANGUAGE_TAGS[locale])} amount={value} />
      </dd>
      <dt className="mt-1 text-sm text-muted-text">{label}</dt>
    </div>
  );
}

function TopPosts({ rows }: { rows: readonly MetricsRowView[] }) {
  const { t, locale } = useI18n();
  const [range] = useState(() => {
    const now = new Date();
    const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - TITLE_LOOKBACK_DAYS);
    return { from: from.toISOString(), to: to.toISOString() };
  });
  const slots = useScheduleRangeQuery('persona-results', range.from, range.to, true, false).data?.slots;
  const titles = useMemo(() => new Map(slots?.map((slot) => [slot.id, slot.title])), [slots]);
  const titleOf = (row: MetricsRowView): string => titles.get(row.postId)
    ?? `${PROVIDER_LABELS[row.provider]}, ${new Date(row.publishedAt).toLocaleDateString(LANGUAGE_TAGS[locale], { day: 'numeric', month: 'short' })}`;
  const best = rows.find((row) => row.views !== null)?.views ?? 0;
  return (
    <div className="mt-8">
      <h2 className="text-xl font-semibold tracking-tight text-ink">{t('personaKit.topPosts')}</h2>
      <ol className="mt-3">
        {rows.map((row) => (
          <li key={`${row.postId}:${row.provider}:${row.externalId}`}>
            <Link href={`/posts/${row.postId}`} className="-mx-2 flex min-h-14 items-center gap-3 rounded-xl p-2 hover:bg-card">
              <span className="shrink-0 [&_svg]:size-5"><ProviderIcon provider={row.provider} /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-medium text-ink">{titleOf(row)}</span>
                <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-sunken">
                  <span
                    className="block h-full rounded-full bg-brand"
                    style={{ width: `${best > 0 && row.views !== null ? Math.round((row.views / best) * 100) : 0}%` }}
                  />
                </span>
              </span>
              <span className="shrink-0 text-base font-semibold text-ink tabular-nums">
                {row.views === null ? t('metrics.notReported') : row.views.toLocaleString(LANGUAGE_TAGS[locale])}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function PersonaResults({ personaId }: { personaId: string }): React.ReactElement | null {
  const { t } = useI18n();
  const target = { personaId, accountId: null, provider: null };
  const recent = useLast24hQuery(target);
  const measured = useMetricsQuery({ ...target, window: '3d', postId: null });
  if (recent.isLoading || measured.isLoading) return null;

  const failed = recent.isError || measured.isError || recent.data?.success === false || measured.data?.success === false;
  if (failed) return <p role="alert" className="text-sm text-destructive">{t('metrics.loadError')}</p>;

  const rows = measured.data?.success ? measured.data.rows : [];
  const gained = recent.data?.success && recent.data.rows.length > 0 ? recent.data.totals : null;
  if (rows.length === 0 && gained === null) return null;
  const totals = summarize(rows);
  return (
    <section aria-label={t('personaKit.results')} data-testid="persona-results">
      <dl className="flex flex-wrap gap-x-10 gap-y-5">
        {gained !== null && gained.views !== null && <Figure label={t('personaKit.viewsToday')} value={gained.views} />}
        {rows.length > 0 && <Figure label={t('personaKit.viewsPosts')} value={totals.views} />}
        {rows.length > 0 && <Figure label={t('personaKit.engagementPosts')} value={totals.engagement} />}
      </dl>
      {rows.length > 0 && <TopPosts rows={sortByViews(rows).slice(0, TOP_POSTS)} />}
    </section>
  );
}
