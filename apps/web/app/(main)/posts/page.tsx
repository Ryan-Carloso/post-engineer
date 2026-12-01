'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useI18n } from '@/lib/i18n/provider';
import type { TranslationKey } from '@/lib/i18n';
import { RANGE_MAX_SLOTS, useHasAnyPostQuery, useScheduleRangeQuery } from '@/lib/schedule-range';
import { useAccessQuery } from '@/lib/access-query';
import { slotDisplayStatus } from './status';
import { cn } from '@/lib/utils';
import { PostsCalendar } from './calendar-provider';
import { slotToCalendarEvent } from './calendar-adapter';
import { CalendarUnavailableFrame, CalendarLoadErrorEmptyState } from './calendar-load-error-frame';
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
import { CalendarLoadingSkeleton } from './loading-skeleton';
import { PostFiltersBar, SlotCard, useJoinsCoverSlots, usePostFilters, usePostJoins } from './post-joins';
import { PageHeader } from '@/components/ui/page-header';
import { SidePanel } from '@/components/ui/side-panel';
import { OnboardingWizard, OnboardingWizardButton } from './onboarding-wizard';
import { PipelineBoard, pipelineAttentionCount } from './pipeline-board';
import { usePipelinePostsQuery } from '@/lib/pipeline-client';
import { useMounted } from '@/hooks/use-mounted';

const MOBILE_QUERY = '(max-width: 767px)';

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
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = searchParams.get('tab') === 'calendario' ? 'calendario' : 'pipeline';
  const mounted = useMounted();
  const pipelineQuery = usePipelinePostsQuery();
  const attention = pipelineAttentionCount(pipelineQuery.data?.posts ?? []);
  const todayKey = dayKey(new Date());
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [pickedKey, setPickedKey] = useState<string | null>(todayKey);
  const isMobile = useIsMobile();
  const [dayPanelOpen, setDayPanelOpen] = useState(false);
  const daySectionRef = useRef<HTMLElement>(null);
  const joins = usePostJoins();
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
  useJoinsCoverSlots(rangeQuery.data?.slots, joins);
  const passes = filters.passes;
  const slotsByDay = useMemo(
    () => bucketByDay((rangeQuery.data?.slots ?? []).filter(passes)),
    [rangeQuery.data, passes],
  );
  const monthPostCount = countMonthPosts(slotsByDay, cursor.year, cursor.month);
  const monthIsEmpty = monthPostCount === 0;
  const selectedKey = monthIsEmpty
    ? null
    : (pickedKey ?? defaultDayForMonth(cursor.year, cursor.month, todayKey, slotsByDay.keys()));
  const selectedSlots = useMemo(
    () => (selectedKey === null ? [] : [...(slotsByDay.get(selectedKey) ?? [])].sort((a, b) => a.slotAt.localeCompare(b.slotAt))),
    [slotsByDay, selectedKey],
  );

  const showsTodayMonth = todayKey.startsWith(`${monthKey(cursor.year, cursor.month)}-`);
  const joinsReady = !joins.isLoading && !joins.isError;
  const askHasAnyPost =
    joinsReady && joins.scheduleById.size > 0 && showsTodayMonth && rangeQuery.data !== undefined && rangeQuery.data.slots.length === 0;
  const hasAnyPostQuery = useHasAnyPostQuery(askHasAnyPost);
  const neverPosted = askHasAnyPost && hasAnyPostQuery.data === false;

  const isLoading = rangeQuery.isLoading || joins.isLoading || (askHasAnyPost && hasAnyPostQuery.isLoading);
  const isError = rangeQuery.isError || joins.isError;
  const isAccountEmpty = !isLoading && !isError && (joins.scheduleById.size === 0 || neverPosted);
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
  const hasActiveFilter = filters.hasActiveFilter;
  const handleClearFilters = filters.clear;
  const emptyReason = hasActiveFilter ? 'filter' : !monthIsEmpty ? 'day' : 'month';
  const dayCount =
    selectedSlots.length === 1
      ? t('posts.calendarDayPostCountOne')
      : t('posts.calendarDayPostCountMany', { count: selectedSlots.length });
  const showInlineSection = isMobile || isAccountEmpty;
  const monthNoteKey: TranslationKey | null =
    isMobile || isAccountEmpty || !monthIsEmpty
      ? null
      : hasActiveFilter
        ? 'posts.filterMonthEmptyTitle'
        : 'posts.calendarMonthEmptyTitle';
  const selectedDayHeading =
    selectedKey === null ? null : t('posts.calendarDayHeading', { date: dayFormat.format(dateFromKey(selectedKey)) });
  const dayEmptyState = <DayEmptyState reason={emptyReason} monthLabel={monthLabel} onClearFilters={handleClearFilters} />;
  const dayCards =
    selectedSlots.length === 0 ? (
      dayEmptyState
    ) : (
      <div className="grid grid-cols-1 gap-2 sm:max-md:grid-cols-2">
        {selectedSlots.map((slot) => (
          <SlotCard key={slot.id} slot={slot} joins={joins} timeOnly hasAccess={hasAccess} />
        ))}
      </div>
    );
  const monthWeeks = gridDays.filter((week) => week.some((day) => day.inMonth)).length;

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
      <div role="tablist" className="mt-4 flex gap-2">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'pipeline'}
          data-testid="posts-tab-pipeline"
          className={cn('rounded-full px-4 py-1.5 text-sm font-semibold', tab === 'pipeline' ? 'bg-ink text-on-ink' : 'bg-card text-muted-text')}
          onClick={() => router.replace(`${pathname}?tab=pipeline`)}
        >
          {t('posts.tabPipeline')}
          {mounted && attention > 0 ? <span data-testid="pipeline-tab-badge" className="ml-2 rounded-full bg-warning-soft px-1.5 text-xs text-warning">{attention}</span> : null}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'calendario'}
          data-testid="posts-tab-calendar"
          className={cn('rounded-full px-4 py-1.5 text-sm font-semibold', tab === 'calendario' ? 'bg-ink text-on-ink' : 'bg-card text-muted-text')}
          onClick={() => router.replace(`${pathname}?tab=calendario`)}
        >
          {t('posts.tabCalendar')}
        </button>
      </div>
      {tab === 'pipeline' ? <PipelineBoard /> : null}
      {tab === 'calendario' ? <>
        <PostFiltersBar
          filters={{ ...filters, clear: handleClearFilters, hasActiveFilter }}
          disabled={isLoading || isAccountEmpty || isError}
          unavailable={isError}
        />

        <div className="mt-4 sm:mt-6">
          <div className="min-w-0 flex-1">
            {isLoading ? (
              <CalendarLoadingSkeleton weeks={monthWeeks} />
            ) : (
              <div className="flex flex-col">
                <div className="min-w-0">
                  {rangeQuery.data?.truncated === true && (
                    <p className="mb-3 text-xs text-muted-foreground">{t('posts.calendarTruncated', { count: RANGE_MAX_SLOTS })}</p>
                  )}
                  {isError ? (
                    <div data-calendar-card className="relative max-w-full min-w-0 rounded-xl border border-line bg-card p-2 sm:p-3">
                      <CalendarUnavailableFrame>
                        <CalendarLoadErrorEmptyState messageKey={loadErrorKey} onRetry={handleRefresh} />
                      </CalendarUnavailableFrame>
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
                        <div className="mt-3">{dayCards}</div>
                      </>
                    )}
                  </section>
                ) : null}
              </div>
            )}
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
      </> : null}
      <OnboardingWizard />
    </div>
  );
}
