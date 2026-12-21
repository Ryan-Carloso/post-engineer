"use client";

import {
  useRef,
  useMemo,
  useCallback,
  useState,
  useEffect,
  useLayoutEffect,
} from "react";
import { createPortal } from "react-dom";
import {
  addWeeks,
  format,
  getWeeksInMonth,
  isSameMonth,
  isWeekend,
  startOfDay,
  startOfMonth,
} from "date-fns";

import { cn } from "@/lib/utils";
import { useMonthEventDrag } from "@/hooks/use-month-event-drag";
import { useMonthEventResize } from "@/hooks/use-month-event-resize";
import { useEventKeyboard } from "@/hooks/use-event-keyboard";
import {
  filterDeclinedEvents,
  generateConsecutiveWeeks,
  parseCellDate,
} from "@/lib/event-utils";
import { isMultiDayEvent } from "@/lib/event-utils";
import { expandRecurringEvents } from "@/lib/recurrence";
import { MonthViewGrid } from "./month-view-grid";
import { MonthViewEvent } from "./month-view-event-item";
import { EventContextMenu } from "./event-context-menu";
import {
  CalendarPopoverBoundaryProvider,
  isEventInsideCalendarPopover,
} from "./calendar-popover-context";
import { CalendarLoadingBar } from "./calendar-loading-bar";
import {
  useCalendar,
  useCalendarConfig,
  useCalendarSeriesScope,
  useCalendarViewSync,
} from "./calendar-provider";
import { EventSeriesScopeDialog } from "./event-series-scope-dialog";
import type { CalendarEvent } from "./calendar-types";
import type { MonthViewProps } from "./week-view-types";

interface ContextMenuState {
  x: number;
  y: number;
  event: CalendarEvent;
}

/**
 * Month grid calendar. Date, events, selection and view settings come from
 * the surrounding CalendarProvider.
 */
export function MonthView({
  showEventPopover = true,
  onEventPopoverExpand,
  className,
}: MonthViewProps) {
  const {
    view,
    currentDate,
    events,
    viewSettings,
    weekStartsOn,
    selectedEvent,
    selectEvent,
    clearSelection,
    updateEvent,
    goToDate,
    showDay,
    loading,
  } = useCalendar();
  const { locale, timeZone } = useCalendarConfig();
  const {
    reportView,
    reportDisplayMonth,
    closeEventPopover,
    reportPasteTarget,
  } = useCalendarViewSync();
  /**
   * Whether the provider navigates by month. False for the commit before it
   * adopts this view (on mount, or right after a switch it doesn't follow).
   */
  const isProviderInSync = view === "month";
  const boundaryRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);

  const selectedEventId = selectedEvent?.id;
  const { showWeekends, showWeekNumbers, showDeclinedEvents } = viewSettings;

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const displayMonth = useMemo(() => startOfMonth(currentDate), [currentDate]);

  const weekRows = useMemo(
    () =>
      generateConsecutiveWeeks(
        displayMonth,
        getWeeksInMonth(displayMonth, { weekStartsOn }),
        weekStartsOn,
        locale,
      ),
    [displayMonth, weekStartsOn, locale],
  );

  // Tell the provider which view is on screen. `reportView` changes with the
  // provider's state, so this also re-checks after every switch. A layout
  // effect: the provider adopts month view before the first paint.
  useLayoutEffect(() => {
    reportView({ view: "month" });
  }, [reportView]);

  // Report the display month to the provider (header and sidebar sync). Not
  // while it is adopting this view: the date is about to change.
  useEffect(() => {
    if (!isProviderInSync) return;
    reportDisplayMonth(displayMonth);
  }, [isProviderInSync, displayMonth, reportDisplayMonth]);

  // Weekday columns in display order, starting on `weekStartsOn`, named in
  // the calendar's locale ("Sun", "Mon") like the rows' days
  const dayNames = useMemo(() => {
    const firstWeek = weekRows[0]?.days ?? [];
    const visibleDays = showWeekends
      ? firstWeek
      : firstWeek.filter((day) => !isWeekend(day.date));
    return visibleDays.map((day) => ({
      full: day.dayName,
      short: format(day.date, "EEEEEE", { locale }),
    }));
  }, [weekRows, showWeekends, locale]);

  const colCount = dayNames.length;
  const gridTemplateColumns = showWeekNumbers
    ? `2rem repeat(${colCount}, minmax(0, 1fr))`
    : `repeat(${colCount}, minmax(0, 1fr))`;

  const handleEventClick = useCallback(
    (event: CalendarEvent) => selectEvent(event.id),
    [selectEvent],
  );

  const { dragState, handleDragPointerDown } = useMonthEventDrag({
    gridRef,
    events,
    onEventChange: updateEvent,
    onEventClick: handleEventClick,
  });

  const { resizeState, handleResizePointerDown } = useMonthEventResize({
    gridRef,
    events,
    onEventChange: updateEvent,
  });

  const isDragging = dragState?.isDragging ?? false;
  const dragEventId = isDragging ? dragState?.eventId : undefined;
  const isResizing = resizeState?.isResizing ?? false;
  const resizeEventId = isResizing ? resizeState?.eventId : undefined;

  /** Whether a day belongs to the month on screen */
  const isDayVisible = useCallback(
    (date: Date) => isSameMonth(date, displayMonth),
    [displayMonth],
  );

  const handleEventKeyDown = useEventKeyboard({
    containerRef: boundaryRef,
    isDayVisible,
    revealDay: goToDate,
  });

  // What the grid draws: repeating events on each of their dates in the
  // rows on screen, generated for them and never stored (ADR-007)
  const rangeStartTime = startOfDay(
    weekRows[0]?.days[0]?.date ?? currentDate,
  ).getTime();
  const rangeEndTime = addWeeks(
    startOfDay(
      weekRows[weekRows.length - 1]?.days[0]?.date ??
        currentDate,
    ),
    1,
  ).getTime();
  const { previewEvents } = useCalendarSeriesScope();
  // A change to a repeating event's date that waits shows on that date, and
  // the events the viewer declined only while they're shown
  const expandedEvents = useMemo(
    () =>
      filterDeclinedEvents(
        previewEvents(
          expandRecurringEvents(
            events,
            { start: new Date(rangeStartTime), end: new Date(rangeEndTime) },
            timeZone,
          ),
        ),
        showDeclinedEvents,
      ),
    [
      events,
      rangeStartTime,
      rangeEndTime,
      timeZone,
      previewEvents,
      showDeclinedEvents,
    ],
  );

  // During resize, substitute the resized event's dates so the grid
  // recalculates layout in real-time (live preview with reflow).
  // Keep isAllDay true so the event stays rendered as a bar even when
  // resized down to a single day.
  const displayEvents = useMemo(() => {
    if (!isResizing || !resizeState) return expandedEvents;
    return expandedEvents.map((ev) =>
      ev.id === resizeState.eventId
        ? {
          ...ev,
          start: resizeState.currentStart,
          end: resizeState.currentEnd,
          isAllDay: true,
        }
        : ev,
    );
  }, [expandedEvents, isResizing, resizeState]);

  const handleContextMenu = useCallback(
    (e: React.MouseEvent, event: CalendarEvent) => {
      e.preventDefault();
      setContextMenu({ x: e.clientX, y: e.clientY, event });
    },
    [],
  );

  const handleRootClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      if (
        isEventInsideCalendarPopover(e) ||
        target.closest("button") ||
        target.closest("[role='button']")
      ) {
        return;
      }
      clearSelection();
    },
    [clearSelection],
  );

  /** Reports the day under the mouse, where a paste goes */
  const handleRootPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== "mouse" || !(e.target instanceof Element)) return;
      const cell = e.target.closest<HTMLElement>("[data-date]");
      const value = cell?.dataset.date;
      if (!value) return;
      reportPasteTarget({ date: parseCellDate(value), hasTime: false });
    },
    [reportPasteTarget],
  );

  return (
    <CalendarPopoverBoundaryProvider
      boundaryRef={boundaryRef}
      headerRef={headerRef}
      view="month"
    >
      <div
        ref={boundaryRef}
        className={cn("flex h-full flex-col", className)}
        aria-busy={loading || undefined}
        onClick={handleRootClick}
        onPointerMove={handleRootPointerMove}
        onKeyDown={handleEventKeyDown}
      >
        {/* Day-of-week header — right-aligned to match day number positions */}
        <div
          ref={headerRef}
          className="relative border-b border-border bg-background"
          style={{ display: "grid", gridTemplateColumns }}
        >
          {showWeekNumbers && (
            <div className="py-2 text-center text-[11px] text-muted-foreground">
              w
            </div>
          )}
          {dayNames.map((name) => (
            <div
              key={name.full}
              className="min-w-0 py-2 text-center text-[13px] text-muted-foreground"
            >
              <span className="sm:hidden">{name.short}</span>
              <span className="hidden sm:inline">{name.full}</span>
            </div>
          ))}
          {loading && <CalendarLoadingBar />}
        </div>

        {/* Month grid — fills remaining space */}
        <div className="min-h-0 flex-1">
          <MonthViewGrid
            weekRows={weekRows}
            events={displayEvents}
            currentMonth={displayMonth}
            showWeekNumbers={showWeekNumbers}
            showWeekends={showWeekends}
            onEventClick={handleEventClick}
            onContextMenu={handleContextMenu}
            onMoreClick={showDay}
            onDayNumberClick={showDay}
            onBackgroundClick={clearSelection}
            onDragPointerDown={handleDragPointerDown}
            onResizePointerDown={handleResizePointerDown}
            selectedEventId={selectedEventId}
            dragEventId={dragEventId}
            resizeEventId={resizeEventId}
            dragTargetDate={isDragging ? dragState?.targetDate : undefined}
            dragEvent={isDragging ? dragState?.event : undefined}
            showEventPopover={showEventPopover}
            onEventChange={updateEvent}
            onEventPopoverExpand={onEventPopoverExpand}
            onEventPopoverClose={closeEventPopover}
            gridRef={gridRef}
          />
        </div>

        {/* Context menu */}
        {contextMenu && (
          <EventContextMenu
            event={contextMenu.event}
            position={{ x: contextMenu.x, y: contextMenu.y }}
            onClose={() => setContextMenu(null)}
            onEventChange={updateEvent}
          />
        )}

        {/* Floating drag copy — portaled to body, follows cursor */}
        {isDragging &&
          dragState &&
          createPortal(
            <div
              aria-hidden
              className="pointer-events-none fixed z-9999 w-48 opacity-80 shadow-lg"
              style={{
                left: dragState.clientX - 96,
                top: dragState.clientY - 10,
              }}
            >
              <MonthViewEvent
                variant={
                  dragState.event.isAllDay || isMultiDayEvent(dragState.event)
                    ? "bar"
                    : "item"
                }
                event={dragState.event}
                isDragging
              />
            </div>,
            document.body,
          )}
      </div>
      {/* Asks "This event / This and following / All events" for a change to a repeating event's date */}
      <EventSeriesScopeDialog />
    </CalendarPopoverBoundaryProvider>
  );
}
