"use client";

import { cn } from "@/lib/utils";
import { useIsPast } from "@/hooks/use-now";
import { isPrimaryPress } from "@/hooks/use-pointer-gesture";
import {
  EventContentSlot,
  useCalendarConfig,
  useIsEventInSelection,
} from "./calendar-provider";
import { SeriesChangeDot } from "./event-series-scope-dialog";
import {
  DECLINED_EVENT_OUTLINE_CLASS,
  DECLINED_EVENT_TEXT_CLASS,
  EVENT_FOCUS_RING_CLASS,
  eventColorStyles,
} from "./calendar-event-item";
import {
  AWAITING_APPROVAL_TINT_CLASS,
  eventStatusNote,
} from "./event-status-mark";
import {
  formatTime,
  getEventLabel,
  isDeclinedByViewer,
  resolveEventColor,
} from "@/lib/event-utils";
import type { CalendarEvent, EventColor } from "./calendar-types";
import type { EventDetailsTriggerProps } from "./week-view-types";

export type MonthViewEventVariant = "bar" | "item";

export interface MonthViewEventProps {
  event: CalendarEvent;
  variant: MonthViewEventVariant;
  roundedLeft?: boolean;
  roundedRight?: boolean;
  isSelected?: boolean;
  isGhost?: boolean;
  isDragging?: boolean;
  isResizing?: boolean;
  detailsTriggerProps?: EventDetailsTriggerProps;
  onClick?: (event: CalendarEvent) => void;
  onContextMenu?: (e: React.MouseEvent, event: CalendarEvent) => void;
  onDragPointerDown?: (
    e: React.PointerEvent<HTMLElement>,
    event: CalendarEvent,
  ) => void;
  onResizePointerDown?: (
    e: React.PointerEvent<HTMLElement>,
    event: CalendarEvent,
    edge: "left" | "right",
  ) => void;
  className?: string;
}

const RESIZE_HOTZONE_PX = 6;

const itemTextStyles: Record<EventColor, { time: string; title: string }> = {
  red: { time: "text-[#8C3030] dark:text-[#CC8585]", title: "text-[#5C1A1A] dark:text-[#F0C4C4]" },
  orange: { time: "text-[#8C4420] dark:text-[#CC9575]", title: "text-[#5C2E14] dark:text-[#F0D4BE]" },
  yellow: { time: "text-[#8C6A1A] dark:text-[#CCAB65]", title: "text-[#5C4410] dark:text-[#F0E0A8]" },
  green: { time: "text-[#2A6640] dark:text-[#75A090]", title: "text-[#1A4D26] dark:text-[#C4E8D0]" },
  blue: { time: "text-[#2A5080] dark:text-[#75A5CC]", title: "text-[#1A3A5C] dark:text-[#C4DAF0]" },
  purple: { time: "text-[#5A3080] dark:text-[#A585CC]", title: "text-[#3D1F5C] dark:text-[#DCC8F0]" },
  gray: { time: "text-[#505050] dark:text-[#AAAAAA]", title: "text-[#3A3A3A] dark:text-[#D8D8D8]" },
};

const rootClassByVariant: Record<MonthViewEventVariant, string> = {
  bar: "relative",
  item: "hover:bg-accent focus-visible:relative",
};

const selectedClassByVariant: Record<MonthViewEventVariant, string> = {
  bar: "",
  item: "bg-accent",
};

const approvalClassByVariant: Record<MonthViewEventVariant, string> = {
  bar: "",
  item: AWAITING_APPROVAL_TINT_CLASS,
};

const placementByVariant = {
  bar: "month-bar",
  item: "month-item",
} as const;

const slotClassByVariant: Record<MonthViewEventVariant, string> = {
  bar: "relative flex h-full min-w-0 flex-1 items-center overflow-hidden",
  item: "flex h-full min-w-0 flex-1 items-center overflow-hidden px-1",
};

export function MonthViewEvent({
  event,
  variant,
  roundedLeft = true,
  roundedRight = true,
  isSelected: isSelectedProp = false,
  isGhost,
  detailsTriggerProps,
  isDragging = false,
  isResizing = false,
  onClick,
  onContextMenu,
  onDragPointerDown,
  onResizePointerDown,
  className,
}: MonthViewEventProps) {
  const isBar = variant === "bar";
  const isInSelection =
    useIsEventInSelection(event.id) && !isGhost && !isDragging;
  const isSelected = isSelectedProp || isInSelection;
  const { calendars, hourCycle, locale, timeZone } = useCalendarConfig();
  const color = resolveEventColor(event, calendars);
  const styles = eventColorStyles[color];
  const itemText = itemTextStyles[color];
  const isDeclined = isDeclinedByViewer(event);
  const showsDeclined = isDeclined && !isSelected;
  const showsApproval = eventStatusNote(event).length > 0 && !isDeclined;
  const eventIsPast = useIsPast(event.end, timeZone);
  const startTimeLabel = isBar ? "" : formatTime(event.start, hourCycle, locale);
  const slotPaddingByVariant: Record<MonthViewEventVariant, string[]> = {
    bar: [roundedLeft ? "pl-1.5" : "pl-1", roundedRight ? "pr-1" : "pr-0"],
    item: [],
  };

  function handleClick(e: React.MouseEvent) {
    e.stopPropagation();
    onClick?.(event);
  }

  function handleContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    onContextMenu?.(e, event);
  }

  function resizeEdge(e: React.MouseEvent<HTMLElement> | React.PointerEvent<HTMLElement>) {
    if (!onResizePointerDown) return null;
    const rect = e.currentTarget.getBoundingClientRect();
    const offsetX = e.clientX - rect.left;
    if (roundedLeft && offsetX <= RESIZE_HOTZONE_PX) return "left" as const;
    if (roundedRight && offsetX >= rect.width - RESIZE_HOTZONE_PX)
      return "right" as const;
    return null;
  }

  function handleMouseMove(e: React.MouseEvent<HTMLElement>) {
    if (!onResizePointerDown) return;
    if (resizeEdge(e)) {
      e.currentTarget.style.setProperty("--cursor", "col-resize");
      return;
    }
    e.currentTarget.style.removeProperty("--cursor");
  }

  function handlePointerDown(e: React.PointerEvent<HTMLElement>) {
    if (!isPrimaryPress(e)) return;
    e.stopPropagation();
    const edge = resizeEdge(e);
    if (edge) {
      onResizePointerDown?.(e, event, edge);
      return;
    }
    onDragPointerDown?.(e, event);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    onClick?.(event);
  }

  const chromeByVariant: Record<MonthViewEventVariant, React.ReactNode> = {
    bar: (
      <>
        <div
          className={cn(
            "absolute inset-0 bg-white dark:bg-[#191919]",
            roundedLeft && "rounded-l-sm",
            roundedRight && "rounded-r-sm",
          )}
        />
        {!showsDeclined && (
          <div
            className={cn(
              "absolute inset-0",
              roundedLeft && "rounded-l-sm",
              roundedRight && "rounded-r-sm",
              isSelected ? styles.border : cn(styles.bg, styles.bgHover),
            )}
          />
        )}
        {roundedLeft && !isSelected && !isDeclined && (
          <div
            className={cn(
              "absolute left-0 top-0 bottom-0 w-1 dark:bg-white dark:mix-blend-overlay",
              "rounded-l-sm",
              styles.border,
            )}
          />
        )}
      </>
    ),
    item: (
      <div
        className={cn(
          "w-1 self-stretch shrink-0 rounded-l-sm",
          isDeclined ? "bg-transparent" : styles.border,
        )}
      />
    ),
  };

  const fallbackByVariant: Record<MonthViewEventVariant, React.ReactNode> = {
    bar: (
      <span
        className={cn(
          "relative text-xs font-semibold leading-tight truncate",
          roundedLeft ? "pl-2" : "pl-1.5",
          roundedRight ? "pr-1" : "pr-0",
          isSelected
            ? "text-white dark:text-white"
            : cn(styles.text, "dark:text-white/80"),
          isDeclined && "line-through",
          showsDeclined && DECLINED_EVENT_TEXT_CLASS,
        )}
      >
        <SeriesChangeDot eventId={event.id} />
        {event.title}
      </span>
    ),
    item: (
      <span className="truncate pl-1.5 pr-1 text-xs leading-tight">
        <span
          className={cn(
            "font-semibold",
            itemText.time,
            isDeclined && DECLINED_EVENT_TEXT_CLASS,
          )}
        >
          {startTimeLabel}
        </span>{" "}
        <span
          className={cn(
            "font-bold",
            itemText.title,
            isDeclined && DECLINED_EVENT_TEXT_CLASS,
          )}
        >
          <SeriesChangeDot eventId={event.id} />
          {event.title}
        </span>
      </span>
    ),
  };

  return (
    <div
      role="button"
      tabIndex={isGhost || isDragging ? -1 : 0}
      aria-hidden={isGhost || isDragging || undefined}
      aria-label={getEventLabel(event, hourCycle, locale)}
      aria-pressed={isSelected}
      {...(!isGhost && !isDragging && detailsTriggerProps)}
      data-event-id={isGhost || isDragging ? undefined : event.id}
      data-awaiting-approval={showsApproval ? "true" : undefined}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
      onPointerDown={handlePointerDown}
      onMouseMove={handleMouseMove}
      onKeyDown={handleKeyDown}
      className={cn(
        "h-5 flex items-center overflow-hidden",
        rootClassByVariant[variant],
        "cursor-default select-none",
        "focus:outline-none",
        EVENT_FOCUS_RING_CLASS,
        roundedLeft && "rounded-l-sm",
        roundedRight && "rounded-r-sm",
        isBar && showsDeclined && DECLINED_EVENT_OUTLINE_CLASS,
        isBar && showsDeclined && !roundedLeft && "border-l-0",
        isBar && showsDeclined && !roundedRight && "border-r-0",
        isSelected && cn(selectedClassByVariant[variant], "z-20"),
        showsApproval && !isSelected && approvalClassByVariant[variant],
        eventIsPast && !isGhost && "opacity-70",
        isGhost && "opacity-30 pointer-events-none",
        className,
      )}
    >
      {chromeByVariant[variant]}
      <EventContentSlot
        event={event}
        view="month"
        placement={placementByVariant[variant]}
        isSelected={isSelected}
        isPast={eventIsPast}
        isDragging={isDragging}
        isResizing={isResizing}
        isCompact
        timeLabel={startTimeLabel}
        className={cn(slotClassByVariant[variant], slotPaddingByVariant[variant])}
        fallback={fallbackByVariant[variant]}
      />
    </div>
  );
}
