'use client';

import { RollingNumber } from '@/components/motion/rolling-number';
import { Card } from '@/components/ui/card';
import { SectionCaption } from '@/components/ui/section-header';
import type { LiveCountView } from '@/lib/contracts/metrics';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

type LiveCount = 'views' | 'likes' | 'comments' | 'saves' | 'viewsPerDay';

function liveTotal(live: readonly LiveCountView[], count: LiveCount): number | null {
  const known = live.flatMap((entry) => {
    const value = entry[count];
    return value === null ? [] : [value];
  });
  return known.length === 0 ? null : known.reduce((total, value) => total + value, 0);
}

export function hasLiveViews(live: readonly LiveCountView[]): boolean {
  return live.some((entry) => entry.views !== null);
}

export function PostStats({ live }: { live: readonly LiveCountView[] }): React.JSX.Element | null {
  const { t, locale } = useI18n();
  if (!hasLiveViews(live)) return null;
  const format = (value: number): string =>
    new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
  const perDay = liveTotal(live, 'viewsPerDay');
  const readAt = live.length === 1 ? live[0].fetchedAt : null;
  const stats = [
    { key: 'views', label: t('posts.metricsViews'), total: liveTotal(live, 'views') },
    { key: 'likes', label: t('posts.metricsLikes'), total: liveTotal(live, 'likes') },
    { key: 'comments', label: t('posts.metricsComments'), total: liveTotal(live, 'comments') },
    { key: 'saves', label: t('posts.metricsSaves'), total: liveTotal(live, 'saves') },
  ].filter((stat) => stat.total !== null);
  return (
    <section aria-label={t('posts.metricsLive')} data-testid="post-stats">
      <Card padding="none" variant="clipped">
        <dl className="flex flex-wrap gap-px bg-line">
          {stats.map((stat) => (
            <div
              key={stat.key}
              className={cn('flex min-w-0 flex-1 flex-col gap-1 bg-card px-4 py-3.5 sm:px-5', stat.key === 'views' && 'basis-full sm:basis-0')}
            >
              <dt className="text-xs font-medium text-muted-text">{stat.label}</dt>
              <dd className="text-2xl leading-8 font-semibold tracking-tight text-ink">
                <RollingNumber value={format(stat.total ?? 0)} amount={stat.total} />
              </dd>
            </div>
          ))}
        </dl>
      </Card>
      {perDay === null && readAt === null ? null : (
        <SectionCaption className="mt-2 flex flex-wrap justify-between gap-x-4">
          {perDay === null ? null : <span>{t('posts.metricsLivePerDay', { count: format(perDay) })}</span>}
          {readAt === null ? null : (
            <span>{t('posts.metricsLiveRead', { date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(readAt)) })}</span>
          )}
        </SectionCaption>
      )}
    </section>
  );
}
