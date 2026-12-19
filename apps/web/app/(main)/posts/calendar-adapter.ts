import type { ScheduledSlot } from '@/lib/api';
import type { DetailedCalendarEvent, EventColor } from '@/components/calendar-types';
import { calendarGroupOf, type CalendarGroup } from './status';

const CALENDAR_GROUP_EVENT_COLOR: Record<CalendarGroup, EventColor> = {
  failed: 'red',
  published: 'green',
  scheduled: 'gray',
};

export const CALENDAR_GROUP_BAR_CLASS: Record<CalendarGroup, string> = {
  failed: 'bg-event-red-border',
  published: 'bg-event-green-border',
  scheduled: 'bg-event-gray-border',
};

export interface CalendarEntryStyle {
  color: EventColor;
  barClass: string;
}

export function calendarEntryStyle(status: string): CalendarEntryStyle {
  const group = calendarGroupOf(status);
  return { color: CALENDAR_GROUP_EVENT_COLOR[group], barClass: CALENDAR_GROUP_BAR_CLASS[group] };
}

export type AdapterSlot = Pick<ScheduledSlot, 'id' | 'scheduleId' | 'slotAt' | 'title'> & { status: string };

export function slotToCalendarEvent(slot: AdapterSlot, titleFallback: string): DetailedCalendarEvent {
  const at = new Date(slot.slotAt);
  return {
    id: slot.id,
    title: slot.title ?? titleFallback,
    start: at,
    end: at,
    color: calendarEntryStyle(slot.status).color,
    calendarId: slot.scheduleId,
  };
}

export function slotsToCalendarEvents(slots: AdapterSlot[], titleFallback: string): DetailedCalendarEvent[] {
  return slots.map((slot) => slotToCalendarEvent(slot, titleFallback));
}
