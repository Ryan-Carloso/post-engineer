import { describe, expect, it } from 'vitest';
import { SCHEDULED_POST_STATUSES } from '@/lib/schedule-status';
import { calendarEntryStyle, slotToCalendarEvent, slotsToCalendarEvents } from '../calendar-adapter';
import type { ScheduledSlot } from '@/lib/api';

type AdapterSlot = Pick<ScheduledSlot, 'id' | 'scheduleId' | 'slotAt' | 'title'> & { status: string };

function slot(overrides: Partial<AdapterSlot> = {}): AdapterSlot {
  return {
    id: 'slot-1',
    scheduleId: 'schedule-1',
    slotAt: '2030-06-01T10:00:00.000Z',
    status: 'ready',
    title: 'Morning topic',
    ...overrides,
  };
}

describe('slotToCalendarEvent', () => {
  it('maps the slot id, title, schedule and instant', () => {
    const event = slotToCalendarEvent(slot(), 'Unknown title');
    expect(event.id).toBe('slot-1');
    expect(event.title).toBe('Morning topic');
    expect(event.calendarId).toBe('schedule-1');
    expect(event.start.getTime()).toBe(Date.parse('2030-06-01T10:00:00.000Z'));
    expect(event.end.getTime()).toBe(Date.parse('2030-06-01T10:00:00.000Z'));
  });

  it('keeps the exact instant, never re-bucketed to a wall clock', () => {
    const event = slotToCalendarEvent(slot({ slotAt: '2030-06-01T02:30:00.000Z' }), 'Unknown title');
    expect(event.start.getTime()).toBe(Date.parse('2030-06-01T02:30:00.000Z'));
    expect(event.end).toEqual(event.start);
  });

  it('falls back to the caller text when the slot has no title', () => {
    expect(slotToCalendarEvent(slot({ title: null }), 'Unknown title').title).toBe('Unknown title');
  });

  it.each([
    ['failed', 'red'],
    ['published', 'green'],
    ['publishing', 'gray'],
    ['ready', 'gray'],
    ['expired', 'red'],
    ['awaiting_approval', 'gray'],
    ['unknown-status', 'gray'],
  ] as const)('paints a %s slot %s without a status note', (status, color) => {
    const event = slotToCalendarEvent(slot({ status }), 'Unknown title');
    expect(event.color).toBe(color);
    expect(event.statusNote).toBeUndefined();
  });
});

describe('calendarEntryStyle', () => {
  it('paints every status as scheduled, success or failed only', () => {
    for (const status of [...SCHEDULED_POST_STATUSES, 'unknown-status']) {
      expect(['gray', 'green', 'red']).toContain(calendarEntryStyle(status).color);
    }
  });
});

describe('slotsToCalendarEvents', () => {
  it('maps every slot in order and none for an empty month', () => {
    const events = slotsToCalendarEvents(
      [slot({ id: 'a', slotAt: '2030-06-01T10:00:00.000Z' }), slot({ id: 'b', slotAt: '2030-06-02T10:00:00.000Z' })],
      'Unknown title',
    );
    expect(events.map((event) => event.id)).toEqual(['a', 'b']);
    expect(slotsToCalendarEvents([], 'Unknown title')).toEqual([]);
  });
});
