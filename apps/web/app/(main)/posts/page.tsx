'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { RANGE_MAX_SLOTS, useHasAnyPostQuery, useScheduleRangeQuery } from '@/lib/schedule-range';
import type { ScheduledSlot } from '@/lib/api';
import { useAccessQuery } from '@/lib/access-query';
import { slotDisplayStatus } from './status';
import { cn } from '@/lib/utils';
import { slotToCalendarEvent } from './calendar-adapter';
import {
  FIRST_WEEKDAY,
  INTL_TAG,
  bucketByDay,
  buildMonthGrid,
  countMonthPosts,
  dateFromKey,
  dayKey,
  defaultDayForMonth,
  gridRange,
  monthKey,
} from './calendar-days';
import { AccountEmptyState, DayEmptyState, NewPostButton } from './day-section';
import { DayPosts } from './day-posts';
import { postsLoadingState } from './loading-state';
import { CalendarLoadingSkeleton, DayCardsSkeleton } from './loading-skeleton';
import { PostFiltersBar, useJoinsCoverSlots, usePostFilters, usePostJoins } from './post-joins';
import { PostsCalendar } from './calendar-provider';
import { useMonthPrefetch } from './use-month-prefetch';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { Button } from '@/components/ui/button';
import { TriangleAlert } from 'lucide-react';
import { BoneyardSkeleton } from '@/components/ui/boneyard-skeleton';
import { SidePanel } from '@/components/ui/side-panel';
import { OnboardingWizard, OnboardingWizardButton } from './onboarding-wizard';
const MOBILE_QUERY = '(max-width: 767px)';

function isEmptyStatePending(
  monthIsEmpty: boolean,
  joinsReady: boolean,
  askHasAnyPost: boolean,
  hasAnyPostResolved: boolean,
): boolean {
  return monthIsEmpty && (!joinsReady || (askHasAnyPost && !hasAnyPostResolved));
}

function monthEmptyNoteKey(state: {
  isMobile: boolean;
  isAccountEmpty: boolean;
  showingPreviousMonth: boolean;
  isLoading: boolean;
  emptyStatePending: boolean;
  monthIsEmpty: boolean;
  hasActiveFilter: boolean;
}): TranslationKey | null {
  if (
    state.isMobile ||
    state.isAccountEmpty ||
    state.showingPreviousMonth ||
    state.isLoading ||
    state.emptyStatePending ||
    !state.monthIsEmpty
  ) {
    return null;
  }
  return state.hasActiveFilter ? 'posts.filterMonthEmptyTitle' : 'posts.calendarMonthEmptyTitle';
}

function shouldAskHasAnyPost(state: {
  joinsReady: boolean;
  showingPreviousMonth: boolean;
  scheduleCount: number;
  showsTodayMonth: boolean;
  rangeSlotCount: number | undefined;
}): boolean {
  return (
    state.joinsReady &&
    !state.showingPreviousMonth &&
    state.scheduleCount > 0 &&
    state.showsTodayMonth &&
    state.rangeSlotCount === 0
  );
}

function monthIsEmptyFor(joinsLoading: boolean, monthPostCount: number): boolean {
  return !joinsLoading && monthPostCount === 0;
}

function filterNeedsJoinsToEvaluate(joinsLoading: boolean, hasActiveFilter: boolean): boolean {
  return joinsLoading && hasActiveFilter;
}

function visibleSlotsByDay<T extends Pick<ScheduledSlot, 'slotAt'>>(
  slots: T[],
  joinsLoading: boolean,
  hasActiveFilter: boolean,
  passes: (slot: T) => boolean,
) {
  if (filterNeedsJoinsToEvaluate(joinsLoading, hasActiveFilter)) return bucketByDay<T>([]);
  if (joinsLoading) return bucketByDay(slots);
  return bucketByDay(slots.filter(passes));
}

function emptyReasonFor(hasActiveFilter: boolean, monthIsEmpty: boolean): 'filter' | 'day' | 'month' {
  if (hasActiveFilter) return 'filter';
  return monthIsEmpty ? 'month' : 'day';
}

function dayCountLabel(t: (key: TranslationKey, values?: Record<string, string | number>) => string, count: number): string {
  return count === 1 ? t('posts.calendarDayPostCountOne') : t('posts.calendarDayPostCountMany', { count });
}

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return isMobile;
}

export default function PostsPage() {
  const { t, locale } = useI18n();
  const todayKey = dayKey(new Date());
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [pickedKey, setPickedKey] = useState<string | null>(todayKey);
  const isMobile = useIsMobile();
  const [dayPanelOpen, setDayPanelOpen] = useState(false);
  const daySectionRef = useRef<HTMLElement>(null);
  const joins = usePostJoins({ withAccounts: isMobile || dayPanelOpen });
  const accessQuery = useAccessQuery();
  const hasAccess = accessQuery.data?.active ?? true;
  const filters = usePostFilters(joins, hasAccess);
  const prevActiveRef = useRef<boolean | undefined>(undefined);

  const firstWeekday = FIRST_WEEKDAY[locale];
  const gridDays = useMemo(() => buildMonthGrid(cursor.year, cursor.month, firstWeekday), [cursor, firstWeekday]);
  const monthRange = useMemo(() => gridRange(gridDays), [gridDays]);
  const rangeQuery = useScheduleRangeQuery(monthKey(cursor.year, cursor.month), monthRange.from, monthRange.to, true);
  const rangeRefetch = rangeQuery.refetch;
  useEffect(() => {
    const active = accessQuery.data?.active;
    if (active === undefined) return;
    if (prevActiveRef.current === true && active === false) {
      void rangeRefetch();
    }
    prevActiveRef.current = active;
  }, [accessQuery.data?.active, rangeRefetch]);
  const showingPreviousMonth = rangeQuery.isPlaceholderData === true;
  useJoinsCoverSlots(showingPreviousMonth ? undefined : rangeQuery.data?.slots, joins);
  const passes = filters.passes;
  const hasActiveFilter = filters.hasActiveFilter;
  const rangeIsPlaceholder = rangeQuery.isPlaceholderData === true;
  const slotsByDay = useMemo(
    () =>
      visibleSlotsByDay(
        rangeIsPlaceholder ? [] : (rangeQuery.data?.slots ?? []),
        joins.isLoading,
        hasActiveFilter,
        passes,
      ),
    [rangeQuery.data, rangeIsPlaceholder, passes, joins.isLoading, hasActiveFilter],
  );
  const monthPostCount = countMonthPosts(slotsByDay, cursor.year, cursor.month);
  const monthIsEmpty = monthIsEmptyFor(joins.isLoading, monthPostCount);
  const selectedKey = monthIsEmpty
    ? null
    : (pickedKey ?? defaultDayForMonth(cursor.year, cursor.month, todayKey, slotsByDay.keys()));
  const selectedSlots = useMemo(
    () => (selectedKey === null ? [] : [...(slotsByDay.get(selectedKey) ?? [])].sort((a, b) => a.slotAt.localeCompare(b.slotAt))),
    [slotsByDay, selectedKey],
  );

  const showsTodayMonth = todayKey.startsWith(`${monthKey(cursor.year, cursor.month)}-`);
  const joinsReady = !joins.isLoading && !joins.isError;
  const askHasAnyPost = shouldAskHasAnyPost({
    joinsReady,
    showingPreviousMonth,
    scheduleCount: joins.scheduleById.size,
    showsTodayMonth,
    rangeSlotCount: rangeQuery.data?.slots.length,
  });
  const hasAnyPostQuery = useHasAnyPostQuery(askHasAnyPost);
  const neverPosted = askHasAnyPost && hasAnyPostQuery.data === false;

  const isLoading = rangeQuery.isLoading || joins.isLoading || (askHasAnyPost && hasAnyPostQuery.isLoading);
  const isError = rangeQuery.isError || joins.isError;
  const { showPageSkeleton, rangePending, dayCardsPending } = postsLoadingState({
    rangeIsLoading: rangeQuery.isLoading,
    rangeIsPlaceholder,
    joinsIsLoading: joins.isLoading,
    checkAnyPost: askHasAnyPost,
    anyPostQueryIsLoading: hasAnyPostQuery.isLoading,
    accountsLoading: joins.accountsLoading,
    selectedSlotCount: selectedSlots.length,
  });
  useMonthPrefetch(cursor.year, cursor.month, locale, !showPageSkeleton && !isError);
  const isAccountEmpty = joinsReady && !isLoading && !isError && (joins.scheduleById.size === 0 || neverPosted);
  const loadErrorKey: TranslationKey = rangeQuery.isError ? 'posts.loadErrorCalendar' : 'posts.loadErrorSupporting';
  const handleSelect = useCallback((key: string) => {
    setPickedKey(key);
    const date = dateFromKey(key);
    setCursor({ year: date.getFullYear(), month: date.getMonth() });
    if (typeof window.matchMedia !== 'function' || !window.matchMedia(MOBILE_QUERY).matches) return;
    requestAnimationFrame(() => {
      const section = daySectionRef.current;
      if (section !== null) section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }, []);
  const handlePickDay = useCallback(
    (key: string) => {
      handleSelect(key);
      if (!isMobile) setDayPanelOpen(true);
    },
    [handleSelect, isMobile],
  );
  const handleMonthNavigate = useCallback((year: number, month: number) => {
    setCursor({ year, month });
    setPickedKey(null);
  }, []);
  const handleGoToToday = useCallback(() => handleSelect(todayKey), [handleSelect, todayKey]);
  const handleCalendarDateChange = useCallback(
    (date: Date) => {
      if (date.getFullYear() === cursor.year && date.getMonth() === cursor.month) return;
      setCursor({ year: date.getFullYear(), month: date.getMonth() });
      setPickedKey(null);
    },
    [cursor],
  );
  const calendarEvents = useMemo(
    () =>
      [...slotsByDay.values()].flatMap((slots) =>
        slots.map((slot) =>
          slotToCalendarEvent(
            { ...slot, status: slotDisplayStatus(slot.status, hasAccess) },
            t('posts.unknownTitle'),
            t('posts.statusAwaitingApproval'),
          ),
        ),
      ),
    [slotsByDay, t, hasAccess],
  );
  const handleRefresh = () => {
    void rangeQuery.refetch();
    joins.refetch();
  };
  const dayFormat = new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: 'short', day: 'numeric', month: 'short' });
  const monthLabel = new Intl.DateTimeFormat(INTL_TAG[locale], { month: 'long', year: 'numeric' }).format(
    new Date(cursor.year, cursor.month, 1),
  );
  const handleClearFilters = filters.clear;
  const emptyReason = emptyReasonFor(hasActiveFilter, monthIsEmpty);
  const dayCount = dayCountLabel(t, selectedSlots.length);
  const showInlineSection = isMobile || isAccountEmpty;
  const emptyStatePending = isEmptyStatePending(monthIsEmpty, joinsReady, askHasAnyPost, hasAnyPostQuery.data !== undefined || hasAnyPostQuery.isError);
  const monthNoteKey = monthEmptyNoteKey({
    isMobile,
    isAccountEmpty,
    showingPreviousMonth: rangePending,
    isLoading,
    emptyStatePending,
    monthIsEmpty,
    hasActiveFilter,
  });
  const selectedDayHeading =
    selectedKey === null ? null : t('posts.calendarDayHeading', { date: dayFormat.format(dateFromKey(selectedKey)) });
  const dayEmptyState = <DayEmptyState reason={emptyReason} monthLabel={monthLabel} onClearFilters={handleClearFilters} />;
  const dayCards = (
    <DayPosts
      isLoading={dayCardsPending}
      slots={selectedSlots}
      joins={joins}
      hasAccess={hasAccess}
      empty={dayEmptyState}
      accountsError={joins.accountsError}
      onRetryAccounts={joins.refetch}
    />
  );
  return (
    <div>
      <PageHeader
        title={t('posts.title')}
        description={t(isError ? 'posts.subtitleLoadError' : 'posts.subtitle')}
        actions={
          <>
            <NewPostButton testId="new-post-button" />
            <OnboardingWizardButton testId="onboarding-reopen-button" />
          </>
        }
      />
      <PostFiltersBar
        filters={{ ...filters, clear: handleClearFilters, hasActiveFilter }}
        disabled={showPageSkeleton || isAccountEmpty || isError || !joinsReady}
        unavailable={isError}
      />

      <div className="mt-4 sm:mt-6">
        <div className="min-w-0 flex-1">
          <BoneyardSkeleton name="posts-calendar" loading={rangeQuery.isLoading} fallback={<CalendarLoadingSkeleton />}>
            {rangeQuery.isLoading ? null : (
              <div className="flex flex-col">
                <div className="min-w-0">
                  {rangeQuery.data?.truncated === true && (
                    <p className="mb-3 text-xs text-muted-foreground">{t('posts.calendarTruncated', { count: RANGE_MAX_SLOTS })}</p>
                  )}
                  {isError ? (
                    <div data-calendar-card className="relative max-w-full min-w-0 rounded-xl border border-line bg-card p-2 sm:p-3">
                      <div
                        data-calendar-unavailable-frame
                        data-calendar-load-error
                        className="flex w-full flex-col items-center justify-center px-4 py-10 text-center sm:px-6"
                      >
                        <EmptyState
                          tone="error"
                          icon={TriangleAlert}
                          title={t(loadErrorKey)}
                          data-calendar-load-error-empty
                          className="w-full max-w-lg"
                          action={(
                            <Button
                              type="button"
                              variant="default"
                              data-load-error-retry
                              className="min-h-10 px-6 font-semibold"
                              onClick={handleRefresh}
                            >
                              {t('posts.loadErrorRetry')}
                            </Button>
                          )}
                        />
                      </div>
                    </div>
                  ) : (
                    <PostsCalendar
                      events={calendarEvents}
                      date={new Date(cursor.year, cursor.month, 1)}
                      weekStartsOn={firstWeekday}
                      locale={locale}
                      loading={rangeQuery.isFetching}
                      muted={isAccountEmpty}
                      todayPressed={!isAccountEmpty && selectedKey === todayKey}
                      onDateChange={handleCalendarDateChange}
                      onSelectDay={handlePickDay}
                      onMonthNavigate={handleMonthNavigate}
                      onGoToToday={handleGoToToday}
                    />
                  )}
                </div>
                {!isError && monthNoteKey !== null && (
                  <p role="status" className="-order-1 mb-3 text-sm font-medium text-muted-foreground">
                    {t(monthNoteKey, { month: monthLabel })}
                  </p>
                )}
                {!isError && showInlineSection ? (
                  <section
                    ref={daySectionRef}
                    aria-live="polite"
                    className={cn('min-w-0 scroll-mt-4', isMobile ? 'order-2 mt-4 pb-24' : '-order-1 mb-4')}
                  >
                    {isAccountEmpty ? (
                      <>
                        <h2 className="text-base font-bold tracking-[-0.01em] text-primary">
                          {t('posts.calendarMonthHeading', { month: monthLabel })}
                        </h2>
                        <div className="mt-3">
                          <AccountEmptyState />
                        </div>
                      </>
                    ) : (
                      <>
                        <h2 className="flex min-h-10 flex-col justify-center gap-0.5 text-base font-bold tracking-[-0.01em] text-primary">
                          {selectedDayHeading === null ? (
                            t('posts.calendarMonthHeading', { month: monthLabel })
                          ) : (
                            <>
                              <span>{selectedDayHeading}</span>
                              {selectedSlots.length > 0 && (
                                <span className="text-sm font-semibold text-muted-foreground">{dayCount}</span>
                              )}
                            </>
                          )}
                        </h2>
                        <div className="mt-3">{emptyStatePending ? <DayCardsSkeleton /> : dayCards}</div>
                      </>
                    )}
                  </section>
                ) : null}
              </div>
            )}
          </BoneyardSkeleton>
        </div>
      </div>
      {!isMobile && !isError && selectedDayHeading !== null && (
        <SidePanel
          open={dayPanelOpen}
          onClose={() => setDayPanelOpen(false)}
          title={selectedDayHeading}
          description={selectedSlots.length > 0 ? dayCount : undefined}
          closeLabel={t('posts.calendarDayPanelClose')}
        >
          {dayCards}
        </SidePanel>
      )}
      <OnboardingWizard />
    </div>
  );
}
