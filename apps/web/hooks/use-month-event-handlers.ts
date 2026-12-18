"use client";

import type { CalendarEvent } from "@/components/calendar-types";
import { isPrimaryPress } from "@/hooks/use-pointer-gesture";

interface MonthEventHandlerProps {
  event: CalendarEvent;
  onClick?: (event: CalendarEvent) => void;
  onContextMenu?: (e: React.MouseEvent, event: CalendarEvent) => void;
  onDragPointerDown?: (
    e: React.PointerEvent<HTMLElement>,
    event: CalendarEvent,
  ) => void;
}

export function useMonthEventHandlers({
  event,
  onClick,
  onContextMenu,
  onDragPointerDown,
}: MonthEventHandlerProps) {
  function handleClick(e: React.MouseEvent) {
    e.stopPropagation();
    onClick?.(event);
  }

  function handleContextMenu(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    onContextMenu?.(e, event);
  }

  function handlePointerDown(e: React.PointerEvent<HTMLElement>) {
    if (!isPrimaryPress(e)) return;
    e.stopPropagation();
    onDragPointerDown?.(e, event);
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    onClick?.(event);
  }

  return { handleClick, handleContextMenu, handleKeyDown, handlePointerDown };
}
