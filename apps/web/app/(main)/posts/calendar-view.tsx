'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react';
import type { ScheduledSlot } from '@/lib/api';
import { useAccessQuery } from '@/lib/access-query';
import { useApiKeysQuery } from '@/lib/api-keys-client';
import { useI18n } from '@/lib/i18n/provider';
import type { Locale } from '@/lib/i18n';
import { RANGE_MAX_SLOTS, useHasAnyPostQuery, useScheduleRangeQuery } from '@/lib/schedule-range';
import { useSocialAccountsQueryWhenEnabled } from '@/lib/social-accounts-queries';
import { SpinnerIcon } from '@/lib/ui';
import { useUrlState, type UrlState } from '@/hooks/use-url-state';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { DeferredLoading } from '@/components/ui/deferred-loading';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AttentionSection } from './attention-section';
import { CommentNoticesSection } from './comment-notices-section';
import {
  FIRST_WEEKDAY,
  INTL_TAG,
  WEEK_LENGTH,
  addDays,
  bucketByDay,
  buildMonthGrid,
  countMonthPosts,
  dateFromKey,
  dayKey,
  gridRange,
  isDayKey,
  monthKey,
  monthWeeks,
  weekFrom,
} from './calendar-days';
import { attentionSlots, homeRange } from './home-days';
import { MonthGrid } from './month-grid';
import { POSTS_NO_PERSONA, PersonaChips, PostFiltersBar, useJoinsCoverSlots, usePostFilters, usePostJoins, type PostFilters, type PostJoins } from './post-joins';
import { StartSteps, type StartProgress } from './start-steps';
import { useMonthPrefetch } from './use-month-prefetch';
import { WeekColumns, WeekDayPicker } from './week-view';

const COMPACT_QUERY = '(max-width: 1023px)';
const NO_SLOTS: ScheduledSlot[] = [];

type CalendarMode = 'week' | 'month';

function useIsCompact(): boolean {
  const [isCompact, setIsCompact] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(COMPACT_QUERY);
    const update = () => setIsCompact(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return isCompact;
}

function useRefetchOnAccessLoss(active: boolean | undefined, refetch: () => Promise<unknown>): void {
  const previous = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    if (active === undefined) return;
    if (previous.current === true && active === false) void refetch();
    previous.current = active;
  }, [active, refetch]);
}

function useStartProgress(joins: PostJoins, enabled: boolean): StartProgress | null {
  const keysQuery = useApiKeysQuery(enabled);
  const accountsQuery = useSocialAccountsQueryWhenEnabled(enabled);
  if (!enabled || accountsQuery.isError) return null;
  return {
    network: (accountsQuery.data?.accounts.length ?? 0) > 0,
    persona: joins.personaNameById.size > 0,
    agent: keysQuery.data?.some((key) => key.revokedAt === null) === true,
  };
}

interface CalendarPeriod {
  mode: CalendarMode;
  startKey: string;
  todayKey: string;
  year: number;
  month: number;
  showsToday: boolean;
  setMode: (mode: CalendarMode) => void;
  openDay: (key: string) => void;
  move: (delta: number) => void;
  goToToday: () => void;
}

function useCalendarPeriod(url: UrlState): CalendarPeriod {
  const todayKey = dayKey(new Date());
  const mode: CalendarMode = url.get('view') === 'month' ? 'month' : 'week';
  const dayParam = url.get('day');
  const startKey = isDayKey(dayParam) ? dayParam : todayKey;
  const start = dateFromKey(startKey);
  const year = start.getFullYear();
  const month = start.getMonth();
  const dayValue = (key: string): string | null => (key === todayKey ? null : key);
  const move = (delta: number): void => {
    if (mode === 'week') {
      url.setParam('day', dayValue(dayKey(addDays(start, delta * WEEK_LENGTH))));
      return;
    }
    const first = dayKey(new Date(year, month + delta, 1));
    url.setParam('day', todayKey.startsWith(first.slice(0, 7)) ? null : first);
  };
  return {
    mode,
    startKey,
    todayKey,
    year,
    month,
    showsToday: mode === 'week' ? startKey === todayKey : todayKey.startsWith(`${monthKey(year, month)}-`),
    setMode: (next) => url.setParam('view', next === 'month' ? next : null),
    openDay: (key) => url.setParams({ view: null, day: dayValue(key) }),
    move,
    goToToday: () => url.setParam('day', null),
  };
}

function periodLabel(period: CalendarPeriod, locale: Locale): string {
  const tag = INTL_TAG[locale];
  if (period.mode === 'week') {
    const start = dateFromKey(period.startKey);
    const day = new Intl.DateTimeFormat(tag, { day: 'numeric', month: 'short' });
    return `${day.format(start)} – ${day.format(addDays(start, WEEK_LENGTH - 1))}`;
  }
  const label = new Intl.DateTimeFormat(tag, { month: 'long', year: 'numeric' }).format(new Date(period.year, period.month, 1));
  return label.charAt(0).toLocaleUpperCase(tag) + label.slice(1);
}

function usePeriodSlots(period: CalendarPeriod, joins: PostJoins, filters: PostFilters) {
  const { locale } = useI18n();
  const { mode, startKey, year, month } = period;
  const weeks = useMemo(
    () => (mode === 'week' ? [weekFrom(startKey)] : buildMonthGrid(year, month, FIRST_WEEKDAY[locale])),
    [mode, startKey, year, month, locale],
  );
  const range = useMemo(() => gridRange(weeks), [weeks]);
  const query = useScheduleRangeQuery(mode === 'week' ? `week-${startKey}` : monthKey(year, month), range.from, range.to, true, false);
  const slots = query.isPlaceholderData ? undefined : query.data?.slots;
  useJoinsCoverSlots(slots, joins);
  const { passes } = filters;
  const ready = slots !== undefined && !joins.isLoading;
  const slotsByDay = useMemo(() => bucketByDay(ready ? slots.filter(passes) : NO_SLOTS), [ready, slots, passes]);
  const hasNoPersona = useMemo(
    () => filters.persona === POSTS_NO_PERSONA || (slots ?? NO_SLOTS).some((slot) => slot.schedule?.personaId === null),
    [slots, filters.persona],
  );
  const count = mode === 'week'
    ? [...slotsByDay.values()].reduce((total, day) => total + day.length, 0)
    : countMonthPosts(slotsByDay, year, month);
  return { weeks, query, ready, slotsByDay, count, hasNoPersona };
}

function LoadError({ onRetry, title }: { onRetry: () => void; title: string }) {
  const { t } = useI18n();
  return (
    <EmptyState
      tone="error"
      icon={TriangleAlert}
      title={title}
      data-calendar-load-error
      action={<Button type="button" data-load-error-retry onClick={onRetry}>{t('posts.loadErrorRetry')}</Button>}
    />
  );
}

function PeriodTabs({ period }: { period: CalendarPeriod }) {
  const { t } = useI18n();
  return (
    <Tabs value={period.mode} onValueChange={(next) => period.setMode(next === 'month' ? 'month' : 'week')} className="w-full sm:w-auto">
      <TabsList aria-label={t('home.viewLabel')} className="flex h-12 w-full sm:w-52">
        <TabsTrigger value="week" className="h-full flex-1">{t('home.viewWeek')}</TabsTrigger>
        <TabsTrigger value="month" className="h-full flex-1">{t('home.viewMonth')}</TabsTrigger>
      </TabsList>
    </Tabs>
  );
}

function PeriodNav({ period, label, ready }: { period: CalendarPeriod; label: string; ready: boolean }) {
  const { t } = useI18n();
  const week = period.mode === 'week';
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-1">
        <Button type="button" variant="ghost" size="icon" aria-label={t(week ? 'home.prevWeek' : 'posts.calendarPrevMonth')} onClick={() => period.move(-1)}>
          <ChevronLeft aria-hidden />
        </Button>
        <Button type="button" variant="ghost" size="icon" aria-label={t(week ? 'home.nextWeek' : 'posts.calendarNextMonth')} onClick={() => period.move(1)}>
          <ChevronRight aria-hidden />
        </Button>
        <h2 aria-live="polite" className="truncate text-lg font-semibold tracking-tight text-ink">{label}</h2>
        {!ready && <span className="ml-1 text-muted-text"><SpinnerIcon /></span>}
      </div>
      {!period.showsToday && (
        <Button type="button" variant="outline" size="sm" onClick={period.goToToday}>{t('posts.calendarGoToToday')}</Button>
      )}
    </div>
  );
}

export function CalendarView() {
  const { t, locale } = useI18n();
  const url = useUrlState();
  const period = useCalendarPeriod(url);
  const isCompact = useIsCompact();
  const joins = usePostJoins();
  const filters = usePostFilters();
  const { weeks, query, ready, slotsByDay, count, hasNoPersona } = usePeriodSlots(period, joins, filters);
  const { refetch } = query;
  useRefetchOnAccessLoss(useAccessQuery().data?.active, refetch);

  const [now] = useState(() => new Date());
  const recentRange = useMemo(() => homeRange(now), [now]);
  const recentQuery = useScheduleRangeQuery(recentRange.key, recentRange.from, recentRange.to, true);
  const recentSlots = recentQuery.data?.slots;
  const attention = useMemo(() => {
    if (recentSlots === undefined || joins.isLoading) return NO_SLOTS;
    return attentionSlots(recentSlots, now, recentQuery.data?.dismissals).filter(filters.passes);
  }, [recentSlots, recentQuery.data?.dismissals, joins.isLoading, filters.passes, now]);

  const failed = query.isError || recentQuery.isError || joins.isError;
  const loading = !failed && (query.isLoading || recentQuery.isLoading || joins.isLoading);
  const nothingRecent = !loading && !failed && recentSlots !== undefined && recentSlots.length === 0;
  const hasAnyPostQuery = useHasAnyPostQuery(nothingRecent);
  const progress = useStartProgress(joins, nothingRecent && hasAnyPostQuery.data === false);
  useMonthPrefetch(period.year, period.month, locale, period.mode === 'month' && !loading && !failed);

  const retryAll = useCallback((): void => {
    void refetch();
    void recentQuery.refetch();
    joins.refetch();
  }, [refetch, recentQuery, joins]);

  if (progress !== null) {
    return (
      <div className="mx-auto max-w-3xl space-y-8">
        <PageHeader title={t('home.startTitle')} />
        <StartSteps progress={progress} />
      </div>
    );
  }

  const label = periodLabel(period, locale);
  const viewProps = { slotsByDay, joins, todayKey: period.todayKey, ready };
  const weekProps = { ...viewProps, days: weeks[0], foldPublished: filters.status === 'all' };
  const WeekBody = isCompact ? WeekDayPicker : WeekColumns;
  const emptyKey = period.mode === 'week' ? 'home.weekEmpty' : 'posts.calendarMonthEmptyTitle';
  const emptyNote = filters.hasActiveFilter ? t('posts.noResultsForFilter') : t(emptyKey, { month: label });

  return (
    <div>
      <PageHeader title={t('home.viewCalendar')} actions={<PeriodTabs period={period} />} className="[&>div:last-child]:w-full sm:[&>div:last-child]:w-auto" />
      {!failed && <AttentionSection slots={attention} joins={joins} />}
      <CommentNoticesSection />
      <div className="mt-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <PersonaChips joins={joins} hasNoPersona={hasNoPersona} selected={filters.persona} onSelect={filters.setPersona} />
        <PostFiltersBar filters={filters} disabled={loading} unavailable={failed} />
      </div>
      <Card padding="none" data-calendar-card className="mt-4 min-w-0 rounded-2xl p-3 sm:p-4">
        {failed ? (
          <LoadError title={t(query.isError ? 'posts.loadErrorCalendar' : 'posts.loadErrorSupporting')} onRetry={retryAll} />
        ) : (
          <DeferredLoading loading={loading} label={t('posts.loadingPosts')} className="py-24">
            <PeriodNav period={period} label={label} ready={ready} />
            {query.data?.truncated === true && (
              <p className="mb-3 text-sm text-muted-text">{t('posts.calendarTruncated', { count: RANGE_MAX_SLOTS })}</p>
            )}
            {ready && count === 0 && <p role="status" className="mb-3 text-sm text-muted-text">{emptyNote}</p>}
            {period.mode === 'week' ? (
              <WeekBody key={period.startKey} {...weekProps} />
            ) : (
              <MonthGrid {...viewProps} weeks={monthWeeks(weeks)} label={label} onPickDay={period.openDay} />
            )}
          </DeferredLoading>
        )}
      </Card>
    </div>
  );
}
