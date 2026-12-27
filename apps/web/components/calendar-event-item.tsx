"use client";

import type {
  EventColor,
  EventDetailsTriggerProps,
} from "./week-view-types";

/**
 * Outline of an event the viewer declined, as Notion Calendar draws it: a
 * dashed border on the page background, without the color fill or bar
 */
export const DECLINED_EVENT_OUTLINE_CLASS =
  "border border-dashed border-muted-foreground/50";

/** Title and time of an event the viewer declined: muted and struck through */
export const DECLINED_EVENT_TEXT_CLASS =
  "text-muted-foreground line-through dark:text-muted-foreground";

export const eventColorStyles: Record<
  EventColor,
  {
    bg: string;
    bgHover: string;
    border: string;
    borderLine: string;
    text: string;
  }
> = {
  red: {
    bg: "bg-event-red-bg",
    bgHover: "hover:bg-event-red-bg/70",
    border: "bg-event-red-border",
    borderLine: "border-event-red-border",
    text: "text-event-red",
  },
  orange: {
    bg: "bg-event-orange-bg",
    bgHover: "hover:bg-event-orange-bg/70",
    border: "bg-event-orange-border",
    borderLine: "border-event-orange-border",
    text: "text-event-orange",
  },
  yellow: {
    bg: "bg-event-yellow-bg",
    bgHover: "hover:bg-event-yellow-bg/70",
    border: "bg-event-yellow-border",
    borderLine: "border-event-yellow-border",
    text: "text-event-yellow",
  },
  green: {
    bg: "bg-event-green-bg",
    bgHover: "hover:bg-event-green-bg/70",
    border: "bg-event-green-border",
    borderLine: "border-event-green-border",
    text: "text-event-green",
  },
  blue: {
    bg: "bg-event-blue-bg",
    bgHover: "hover:bg-event-blue-bg/70",
    border: "bg-event-blue-border",
    borderLine: "border-event-blue-border",
    text: "text-event-blue",
  },
  purple: {
    bg: "bg-event-purple-bg",
    bgHover: "hover:bg-event-purple-bg/70",
    border: "bg-event-purple-border",
    borderLine: "border-event-purple-border",
    text: "text-event-purple",
  },
  gray: {
    bg: "bg-event-gray-bg",
    bgHover: "hover:bg-event-gray-bg/70",
    border: "bg-event-gray-border",
    borderLine: "border-event-gray-border",
    text: "text-event-gray",
  },
};

/**
 * Keyboard focus ring for events: a border on an `::after` overlay, painted
 * above the event's absolutely positioned background layers (which cover an
 * outline) and inside its box (so clipping and neighbors don't hide it).
 * Shown only for keyboard focus (`focus-visible`), never on click. The
 * event must be positioned.
 */
export const EVENT_FOCUS_RING_CLASS =
  "focus-visible:after:pointer-events-none focus-visible:after:absolute focus-visible:after:inset-0 focus-visible:after:rounded-[inherit] focus-visible:after:border-2 focus-visible:after:border-ring";

interface EventDetailsTriggerOptions {
  /** Whether the event opens its details in a popover at all */
  showEventPopover: boolean;
  /** Whether the event's details popover is open */
  showPopover: boolean;
  /** The popover panel's id */
  detailsId: string;
}

/**
 * ARIA for an event element that opens the event's details in a popover:
 * what it opens, whether that is open now, and the panel it controls.
 */
export function getEventDetailsTriggerProps({
  showEventPopover,
  showPopover,
  detailsId,
}: EventDetailsTriggerOptions): EventDetailsTriggerProps {
  if (!showEventPopover) return {};
  return {
    "aria-haspopup": "dialog",
    "aria-expanded": showPopover,
    "aria-controls": showPopover ? detailsId : undefined,
  };
}
