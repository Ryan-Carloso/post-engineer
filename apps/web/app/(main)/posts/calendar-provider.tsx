'use client';

import { useCallback, useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { enUS, ptBR } from 'date-fns/locale';
import { format } from 'date-fns';
import { CalendarProvider } from '@/components/calendar-provider';
import { MonthView } from '@/components/month-view';
import { CalendarLegend } from './calendar-legend';
import type { DetailedCalendarEvent } from '@/components/calendar-types';
import { useI18n } from '@/lib/i18n/provider';
import type { Locale } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

const NAV_ARROW_CLASS =
  'inline-flex size-10 min-h-10 min-w-10 shrink-0 items-center justify-center rounded-md p-0 text-ink transition-colors select-none hover:bg-sunken active:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-50 [&_svg]:size-6 [&_svg]:stroke-[2.5] [&_svg]:text-ink';

const DRAG_THRESHOLD_PX = 4;

const CALENDAR_HEIGHT_CLASS = 'h-128 sm:h-150 md:h-[max(32rem,calc(100dvh-21rem))]';

export interface PostsCalendarProps {
  events: DetailedCalendarEvent[];
  date: Date;
  weekStartsOn: 0 | 1;
  locale: Locale;
  loading: boolean;
  muted?: boolean;
  todayPressed: boolean;
  onDateChange: (date: Date) => void;
  onSelectDay: (key: string) => void;
  onMonthNavigate: (year: number, month: number) => void;
  onGoToToday: () => void;
}

function shiftMonth(date: Date, delta: number): { year: number; month: number } {
  const shifted = new Date(date.getFullYear(), date.getMonth() + delta, 1);
  return { year: shifted.getFullYear(), month: shifted.getMonth() };
}

export function PostsCalendar({
  events,
  date,
  weekStartsOn,
  locale,
  loading,
  muted = false,
  todayPressed,
  onDateChange,
  onSelectDay,
  onMonthNavigate,
  onGoToToday,
}: PostsCalendarProps) {
  const { t } = useI18n();
  const router = useRouter();
  const dragStartRef = useRef<{ x: number; y: number; eventId: string | null } | null>(null);
  const monthRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = monthRef.current;
    if (el === null) return;
    const blockWheelNav = (event: WheelEvent) => event.stopPropagation();
    el.addEventListener('wheel', blockWheelNav, { capture: true });
    return () => el.removeEventListener('wheel', blockWheelNav, { capture: true });
  }, []);

  const handleEventSelect = useCallback(
    (eventId: string) => {
      router.push(`/posts/${eventId}`);
    },
    [router],
  );

  useEffect(() => {
    const el = monthRef.current;
    if (el === null) return;
    const selectClickedDay = (event: MouseEvent) => {
      if (muted) return;
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('[data-event-id]')) return;
      const key = event.target.closest<HTMLElement>('[data-date]')?.dataset.date;
      if (!key) return;
      event.stopPropagation();
      onSelectDay(key);
    };
    el.addEventListener('click', selectClickedDay);
    return () => el.removeEventListener('click', selectClickedDay);
  }, [muted, onSelectDay]);

  const handleEventPointerDownCapture = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const eventId = (event.target as HTMLElement).closest('[data-event-id]')?.getAttribute('data-event-id') ?? null;
    dragStartRef.current = { x: event.clientX, y: event.clientY, eventId };
    if (eventId === null) return;
    event.stopPropagation();
  }, []);

  const handleGridClickCapture = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      const start = dragStartRef.current;
      dragStartRef.current = null;
      if (start !== null && start.eventId !== null) {
        const eventId = (event.target as HTMLElement).closest('[data-event-id]')?.getAttribute('data-event-id');
        if (eventId === start.eventId) {
          const moved =
            Math.abs(event.clientX - start.x) > DRAG_THRESHOLD_PX || Math.abs(event.clientY - start.y) > DRAG_THRESHOLD_PX;
          if (moved) {
            event.stopPropagation();
            return;
          }
        }
      }
    },
    [],
  );

  const handleEventContextMenuCapture = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('[data-event-id]')) event.stopPropagation();
  }, []);

  const handleEventKeyDownCapture = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.altKey && (event.target as HTMLElement).closest('[data-event-id]')) {
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        event.stopPropagation();
      }
    }
  }, []);

  const prev = shiftMonth(date, -1);
  const next = shiftMonth(date, 1);
  const dateFnsLocale = locale === 'pt' ? ptBR : enUS;
  const caption = format(date, 'LLLL yyyy', { locale: dateFnsLocale });
  const captionLabel = caption.charAt(0).toUpperCase() + caption.slice(1);
  return (
    <Card
      padding="none"
      data-calendar-card
      className={cn('relative max-w-full min-w-0 rounded-xl p-2 sm:p-3', muted && 'pointer-events-none')}
    >
      <div className="mb-2 flex w-full flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1">
          <nav className="flex shrink-0 items-center gap-0.5" aria-label={captionLabel}>
            <button
              type="button"
              onClick={() => onMonthNavigate(prev.year, prev.month)}
              disabled={muted}
              aria-label={t('posts.calendarPrevMonth')}
              className={NAV_ARROW_CLASS}
            >
              <ChevronLeft aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => onMonthNavigate(next.year, next.month)}
              disabled={muted}
              aria-label={t('posts.calendarNextMonth')}
              className={NAV_ARROW_CLASS}
            >
              <ChevronRight aria-hidden />
            </button>
          </nav>
          <div className="min-w-0">
            <div className="truncate text-base font-bold text-primary sm:text-base">{captionLabel}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={onGoToToday}
            disabled={muted}
            aria-pressed={todayPressed}
            className={cn(
              'hidden h-10 rounded-md px-3 text-sm font-semibold sm:inline-flex',
              todayPressed ? 'bg-brand text-white hover:bg-brand-hover' : 'border border-input bg-card text-primary hover:bg-sunken',
            )}
          >
            {t('posts.calendarGoToToday')}
          </Button>
        </div>
      </div>
      <CalendarLegend />
      <CalendarProvider
        events={events}
        view="month"
        date={date}
        onDateChange={onDateChange}
        weekStartsOn={weekStartsOn}
        locale={dateFnsLocale}
        hourCycle={locale === 'pt' ? 24 : 12}
        loading={loading}
        createEvent={() => null}
        onEventSelect={handleEventSelect}
      >
        <div
          ref={monthRef}
          data-posts-calendar-month
          role="group"
          aria-label={captionLabel}
          className={CALENDAR_HEIGHT_CLASS}
          onPointerDownCapture={handleEventPointerDownCapture}
          onClickCapture={handleGridClickCapture}
          onContextMenuCapture={handleEventContextMenuCapture}
          onKeyDownCapture={handleEventKeyDownCapture}
        >
          <MonthView showEventPopover={false} />
        </div>
      </CalendarProvider>
    </Card>
  );
}
