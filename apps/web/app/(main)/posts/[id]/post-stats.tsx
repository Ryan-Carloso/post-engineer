'use client';

import { RollingNumber } from '@/components/motion/rolling-number';
import type { LiveCountView } from '@/lib/contracts/metrics';
import { useI18n } from '@/lib/i18n/provider';

type LiveCount = 'views' | 'likes' | 'comments' | 'saves';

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
  const stats = [
    { key: 'views', label: t('posts.metricsViews'), total: liveTotal(live, 'views') },
    { key: 'likes', label: t('posts.metricsLikes'), total: liveTotal(live, 'likes') },
    { key: 'comments', label: t('posts.metricsComments'), total: liveTotal(live, 'comments') },
    { key: 'saves', label: t('posts.metricsSaves'), total: liveTotal(live, 'saves') },
  ].filter((stat) => stat.total !== null);
  return (
    <dl aria-label={t('posts.metricsLive')} data-testid="post-stats" className="flex flex-wrap gap-x-10 gap-y-4">
      {stats.map((stat) => (
        <div key={stat.key} className="flex flex-col-reverse">
          <dt className="text-sm text-muted-text">{stat.label}</dt>
          <dd className="text-2xl leading-8 font-semibold tracking-tight text-ink">
            <RollingNumber value={format(stat.total ?? 0)} amount={stat.total} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
