import { Clock } from 'lucide-react';
import type { CalendarEvent } from '@/components/calendar-types';

export const AWAITING_APPROVAL_TINT_CLASS = 'bg-event-yellow-bg';
export const AWAITING_APPROVAL_BAR_CLASS = 'bg-event-yellow-border';

export function eventStatusNote(event: Pick<CalendarEvent, 'statusNote'>): string {
  const note = event.statusNote;
  return typeof note === 'string' ? note : '';
}

export function EventStatusMark({ event }: { event: Pick<CalendarEvent, 'statusNote'> }) {
  if (eventStatusNote(event).length === 0) return null;
  return (
    <Clock
      data-awaiting-approval-icon=""
      className="mr-0.5 ml-1 inline size-3 shrink-0 align-[-2px] text-event-yellow"
      aria-hidden
    />
  );
}
