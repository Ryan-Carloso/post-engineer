'use client';

import { useI18n } from '@/lib/i18n/provider';

const SHAPE = 'animate-pulse bg-line';

function LoadingLabel() {
  const { t } = useI18n();
  return <p className="mb-3 text-sm font-medium text-muted-foreground">{t('posts.loadingPosts')}</p>;
}

const DAY_CARD_COUNT = 2;

export function DayCardsSkeleton() {
  return (
    <div aria-hidden data-skeleton-day-cards className="grid grid-cols-1 gap-2 sm:max-md:grid-cols-2">
      {Array.from({ length: DAY_CARD_COUNT }, (_, i) => (
        <div key={`day-card-${i}`} data-skeleton-day-card className="h-20 rounded-xl border border-line bg-card p-3">
          <div className={`${SHAPE} h-4 w-2/3 rounded`} />
          <div className={`${SHAPE} mt-2 h-3 w-1/2 rounded`} />
        </div>
      ))}
    </div>
  );
}

const CALENDAR_WEEKS = 6;

export function CalendarLoadingSkeleton() {
  return (
    <div role="status" data-route-loading="posts-calendar">
      <LoadingLabel />
      <div>
        <div aria-hidden data-skeleton-calendar className="min-w-0 rounded-xl border border-line bg-card p-2 sm:p-4">
          <div className="mb-3 flex items-center justify-between">
            <div className={`h-5 w-32 rounded ${SHAPE}`} />
            <div className="flex gap-1">
              <div className={`size-10 rounded-md ${SHAPE}`} />
              <div className={`h-10 w-16 rounded-md ${SHAPE}`} />
              <div className={`size-10 rounded-md ${SHAPE}`} />
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: 7 }, (_, i) => (
              <div key={`weekday-${i}`} className={`h-4 rounded ${SHAPE}`} />
            ))}
            {Array.from({ length: CALENDAR_WEEKS * 7 }, (_, i) => (
              <div
                key={`day-${i}`}
                data-skeleton-day
                className={`flex h-20 flex-col items-center justify-start gap-1 rounded-md pt-1 opacity-60 sm:h-24 lg:h-32 ${SHAPE}`}
              >
                <div className={`size-5 rounded-full bg-line/80`} data-skeleton-day-number />
              </div>
            ))}
          </div>
        </div>
        <div aria-hidden data-skeleton-panel className="mt-6 min-w-0 md:hidden">
          <div className={`h-5 w-64 max-w-full rounded ${SHAPE}`} />
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {Array.from({ length: 2 }, (_, i) => (
              <div key={`card-${i}`} className={`h-36 rounded-xl opacity-60 ${SHAPE}`} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function DayPostsLoadingLabel() {
  const { t } = useI18n();
  return <span className="sr-only">{t('posts.loadingPosts')}</span>;
}

export function DayPostsSkeleton() {
  return (
    <div role="status" aria-busy="true" className="grid grid-cols-1 gap-2 sm:max-md:grid-cols-2">
      <DayPostsLoadingLabel />
      {[0, 1].map((index) => (
        <div key={index} className="skeleton-shimmer h-32 rounded-xl" />
      ))}
    </div>
  );
}
