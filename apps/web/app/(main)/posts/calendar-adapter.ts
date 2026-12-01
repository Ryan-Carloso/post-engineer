import type { ScheduledSlot } from '@/lib/api';
import type { DetailedCalendarEvent, EventColor } from '@/components/calendar-types';
import { AWAITING_APPROVAL_BAR_CLASS, AWAITING_APPROVAL_TINT_CLASS } from '@/components/event-status-mark';
import { PIPELINE_ATTENTION_STATUSES } from '@/lib/pipeline-contract';
import { calendarGroupOf, type CalendarGroup } from './status';

const CALENDAR_GROUP_EVENT_COLOR: Record<CalendarGroup, EventColor> = {
  failed: 'red',
  published: 'green',
  inProgress: 'blue',
  awaitingApproval: 'yellow',
  scheduled: 'gray',
  expired: 'gray',
  paused: 'gray',
};

export const CALENDAR_GROUP_BAR_CLASS: Record<CalendarGroup, string> = {
  failed: 'bg-event-red-border',
  published: 'bg-event-green-border',
  inProgress: 'bg-event-blue-border',
  awaitingApproval: AWAITING_APPROVAL_BAR_CLASS,
  scheduled: 'bg-event-gray-border',
  expired: 'bg-event-gray-border',
  paused: 'bg-event-gray-border',
};

export interface CalendarEntryStyle {
  color: EventColor;
  tintClass: string;
  barClass: string;
  showClock: boolean;
}

export function calendarEntryStyle(status: string, pipelineStatus?: string | null): CalendarEntryStyle {
  const awaiting =
    calendarGroupOf(status) === 'awaitingApproval' ||
    (pipelineStatus !== undefined && pipelineStatus !== null && (PIPELINE_ATTENTION_STATUSES as readonly string[]).includes(pipelineStatus));
  const group: CalendarGroup = awaiting ? 'awaitingApproval' : calendarGroupOf(status);
  return {
    color: CALENDAR_GROUP_EVENT_COLOR[group],
    tintClass: awaiting ? AWAITING_APPROVAL_TINT_CLASS : '',
    barClass: CALENDAR_GROUP_BAR_CLASS[group],
    showClock: awaiting,
  };
}

export type AdapterSlot = Pick<ScheduledSlot, 'id' | 'scheduleId' | 'slotAt' | 'title' | 'pipelineStatus'> & { status: string };

export function slotToCalendarEvent(slot: AdapterSlot, titleFallback: string, awaitingApprovalNote = ''): DetailedCalendarEvent {
  const at = new Date(slot.slotAt);
  const style = calendarEntryStyle(slot.status, slot.pipelineStatus);
  return {
    id: slot.id,
    title: slot.title ?? titleFallback,
    start: at,
    end: at,
    color: style.color,
    calendarId: slot.scheduleId,
    statusNote: style.showClock && awaitingApprovalNote.length > 0 ? awaitingApprovalNote : undefined,
  };
}

export function slotsToCalendarEvents(slots: AdapterSlot[], titleFallback: string, awaitingApprovalNote = ''): DetailedCalendarEvent[] {
  return slots.map((slot) => slotToCalendarEvent(slot, titleFallback, awaitingApprovalNote));
}
