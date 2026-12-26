'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { RANGE_MAX_SLOTS, useHasAnyPostQuery, useScheduleRangeQuery, type ScheduleRange } from '@/lib/schedule-range';
import type { ScheduledSlot } from '@/lib/api';
import { useAccessQuery } from '@/lib/access-query';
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
import { AccountEmptyState, DayEmptyState } from './day-section';
import { DayPosts } from './day-posts';
import { postsLoadingState } from './loading-state';
import { PostFiltersBar, useJoinsCoverSlots, usePostFilters, usePostJoins } from './post-joins';
import { PostsCalendar } from './calendar-provider';
import { useMonthPrefetch } from './use-month-prefetch';
import { EmptyState } from '@/components/ui/empty-state';
import { Button } from '@/components/ui/button';
import { TriangleAlert } from 'lucide-react';
import { DeferredLoading } from '@/components/ui/deferred-loading';
import { SidePanel } from '@/components/ui/side-panel';
import { Card } from '@/components/ui/card';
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

function awayFromToday(showsTodayMonth: boolean, selectedKey: string | null, todayKey: string): boolean {
  return !showsTodayMonth || (selectedKey !== null && selectedKey !== todayKey);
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

function useRefetchOnAccessLoss(active: boolean | undefined, refetch: () => Promise<unknown>): void {
  const previous = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (active === undefined) return;
    if (previous.current === true && active === false) void refetch();
    previous.current = active;
  }, [active, refetch]);
}

function shownSlots(range: ScheduleRange | undefined, isPlaceholder: boolean): ScheduledSlot[] {
  return range === undefined || isPlaceholder ? [] : range.slots;
}

function slotsOfDay(slotsByDay: ReadonlyMap<string, ScheduledSlot[]>, key: string | null): ScheduledSlot[] {
  const slots = key === null ? undefined : slotsByDay.get(key);
  return slots === undefined ? [] : [...slots].sort((a, b) => a.slotAt.localeCompare(b.slotAt));
}

function loadErrorKeyFor(rangeFailed: boolean): TranslationKey {
  return rangeFailed ? 'posts.loadErrorCalendar' : 'posts.loadErrorSupporting';
}

function inlineSectionClass(isMobile: boolean): string {
  return cn('min-w-0 scroll-mt-4', isMobile ? 'order-2 mt-4 pb-24' : '-order-1 mb-4');
}

function CalendarLoadError({ titleKey, onRetry }: { titleKey: TranslationKey; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <Card padding="none" data-calendar-card className="relative max-w-full min-w-0 rounded-xl p-2 sm:p-3">
      <div
        data-calendar-unavailable-frame
        data-calendar-load-error
        className="flex w-full flex-col items-center justify-center px-4 py-10 text-center sm:px-6"
      >
        <EmptyState
          tone="error"
          icon={TriangleAlert}
          title={t(titleKey)}
          data-calendar-load-error-empty
          className="w-full max-w-lg"
          action={(
            <Button
              type="button"
              variant="default"
              data-load-error-retry
              className="min-h-10 px-6 font-semibold"
              onClick={onRetry}
            >
              {t('posts.loadErrorRetry')}
            </Button>
          )}
        />
      </div>
    </Card>
  );
}

function InlineHeading({ monthLabel, dayHeading, dayCount }: { monthLabel: string; dayHeading: string | null; dayCount: string | null }) {
  const { t } = useI18n();
  return (
    <h2 className="flex min-h-10 flex-col justify-center gap-0.5 text-base font-bold tracking-tight text-primary">
      <span>{dayHeading ?? t('posts.calendarMonthHeading', { month: monthLabel })}</span>
      {dayHeading !== null && dayCount !== null && <span className="text-sm font-semibold text-muted-foreground">{dayCount}</span>}
    </h2>
  );
}

export function CalendarView() {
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
  const filters = usePostFilters(joins);

  const firstWeekday = FIRST_WEEKDAY[locale];
  const gridDays = useMemo(() => buildMonthGrid(cursor.year, cursor.month, firstWeekday), [cursor, firstWeekday]);
  const monthRange = useMemo(() => gridRange(gridDays), [gridDays]);
  const rangeQuery = useScheduleRangeQuery(monthKey(cursor.year, cursor.month), monthRange.from, monthRange.to, true, false);
  const rangeRefetch = rangeQuery.refetch;
  useRefetchOnAccessLoss(accessQuery.data?.active, rangeRefetch);
  const showingPreviousMonth = rangeQuery.isPlaceholderData === true;
  useJoinsCoverSlots(showingPreviousMonth ? undefined : rangeQuery.data?.slots, joins);
  const passes = filters.passes;
  const hasActiveFilter = filters.hasActiveFilter;
  const rangeIsPlaceholder = rangeQuery.isPlaceholderData === true;
  const slotsByDay = useMemo(
    () =>
      visibleSlotsByDay(
        shownSlots(rangeQuery.data, rangeIsPlaceholder),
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
    () => slotsOfDay(slotsByDay, selectedKey),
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
  const { pageLoading, rangePending, dayCardsPending } = postsLoadingState({
    rangeIsLoading: rangeQuery.isLoading,
    rangeIsPlaceholder,
    joinsIsLoading: joins.isLoading,
    checkAnyPost: askHasAnyPost,
    anyPostQueryIsLoading: hasAnyPostQuery.isLoading,
    accountsLoading: joins.accountsLoading,
    selectedSlotCount: selectedSlots.length,
  });
  useMonthPrefetch(cursor.year, cursor.month, locale, !pageLoading && !isError);
  const isAccountEmpty = joinsReady && !isLoading && !isError && (joins.scheduleById.size === 0 || neverPosted);
  const loadErrorKey = loadErrorKeyFor(rangeQuery.isError);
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
          slotToCalendarEvent(slot, t('posts.unknownTitle')),
        ),
      ),
    [slotsByDay, t],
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
  const dayCount = selectedSlots.length > 0 ? dayCountLabel(t, selectedSlots.length) : null;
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
      isLoading={dayCardsPending || emptyStatePending}
      slots={selectedSlots}
      joins={joins}
      empty={dayEmptyState}
      accountsError={joins.accountsError}
      onRetryAccounts={joins.refetch}
    />
  );
  return (
    <div>
      <PostFiltersBar
        filters={{ ...filters, clear: handleClearFilters, hasActiveFilter }}
        disabled={pageLoading || isAccountEmpty || isError || !joinsReady}
        unavailable={isError}
      />

      <div className="mt-3">
        <div className="min-w-0 flex-1">
          <DeferredLoading loading={rangeQuery.isLoading} label={t('posts.loadingPosts')}>
            <div className="flex flex-col">
              <div className="min-w-0">
                {rangeQuery.data?.truncated === true && (
                  <p className="mb-3 text-xs text-muted-foreground">{t('posts.calendarTruncated', { count: RANGE_MAX_SLOTS })}</p>
                )}
                {isError ? (
                  <CalendarLoadError titleKey={loadErrorKey} onRetry={handleRefresh} />
                ) : (
                  <PostsCalendar
                    events={calendarEvents}
                    date={new Date(cursor.year, cursor.month, 1)}
                    weekStartsOn={firstWeekday}
                    locale={locale}
                    loading={rangeQuery.isFetching}
                    muted={isAccountEmpty}
                    showGoToToday={awayFromToday(showsTodayMonth, selectedKey, todayKey)}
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
                  className={inlineSectionClass(isMobile)}
                >
                  {isAccountEmpty ? (
                    <>
                      <InlineHeading monthLabel={monthLabel} dayHeading={null} dayCount={null} />
                      <div className="mt-3"><AccountEmptyState /></div>
                    </>
                  ) : (
                    <>
                      <InlineHeading monthLabel={monthLabel} dayHeading={selectedDayHeading} dayCount={dayCount} />
                      <div className="mt-3">{dayCards}</div>
                    </>
                  )}
                </section>
              ) : null}
            </div>
          </DeferredLoading>
        </div>
      </div>
      {!isMobile && !isError && selectedDayHeading !== null && (
        <SidePanel
          open={dayPanelOpen}
          onClose={() => setDayPanelOpen(false)}
          title={selectedDayHeading}
          description={dayCount ?? undefined}
          closeLabel={t('posts.calendarDayPanelClose')}
        >
          {dayCards}
        </SidePanel>
      )}
    </div>
  );
}
