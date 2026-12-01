import { describe, expect, it } from 'vitest';
import { AWAITING_APPROVAL_BAR_CLASS, AWAITING_APPROVAL_TINT_CLASS } from '@/components/event-status-mark';
import { SCHEDULED_POST_STATUSES } from '@/lib/schedule-status';
import { calendarEntryStyle, slotToCalendarEvent, slotsToCalendarEvents } from '../calendar-adapter';
import type { ScheduledSlot } from '@/lib/api';

type AdapterSlot = Pick<ScheduledSlot, 'id' | 'scheduleId' | 'slotAt' | 'title' | 'pipelineStatus'> & { status: string };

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
    ['publishing', 'blue'],
    ['ready', 'gray'],
    ['expired', 'gray'],
    ['paused', 'gray'],
    ['unknown-status', 'gray'],
  ] as const)('paints a %s slot %s and ignores an approval note', (status, color) => {
    expect(slotToCalendarEvent(slot({ status }), 'Unknown title').color).toBe(color);
    expect(slotToCalendarEvent(slot({ status }), 'Unknown title', 'Awaiting approval').statusNote).toBeUndefined();
  });

  it('paints awaiting approval yellow and keeps the localized note', () => {
    const event = slotToCalendarEvent(slot({ status: 'awaiting_approval' }), 'Unknown title', 'Aguardando aprovação');
    expect(event.color).toBe('yellow');
    expect(event.statusNote).toBe('Aguardando aprovação');
  });

  it.each([
    'prompt_failed',
    'script_awaiting_approval',
    'video_awaiting_approval',
  ] as const)('paints a pending pipeline post awaiting action yellow', (pipelineStatus) => {
    const event = slotToCalendarEvent(slot({ status: 'pending', pipelineStatus }), 'Unknown title', 'Aguardando aprovação');
    expect(event.color).toBe('yellow');
    expect(event.statusNote).toBe('Aguardando aprovação');
  });

  it('keeps a pipeline post the agent is still working on gray', () => {
    expect(slotToCalendarEvent(slot({ status: 'pending', pipelineStatus: 'prompt' }), 'Unknown title').color).toBe('gray');
    expect(slotToCalendarEvent(slot({ status: 'pending', pipelineStatus: 'video_generating' }), 'Unknown title').color).toBe('gray');
    expect(slotToCalendarEvent(slot({ status: 'ready', pipelineStatus: 'scheduled' }), 'Unknown title').color).toBe('gray');
  });

  it('omits the note when the caller does not pass one', () => {
    expect(slotToCalendarEvent(slot({ status: 'awaiting_approval' }), 'Unknown title').statusNote).toBeUndefined();
    expect(slotToCalendarEvent(slot({ status: 'awaiting_approval' }), 'Unknown title').color).toBe('yellow');
  });
});

describe('calendarEntryStyle', () => {
  it('gives only awaiting approval the amber tint, bar and clock', () => {
    const awaiting = calendarEntryStyle('awaiting_approval');
    expect(awaiting).toEqual({
      color: 'yellow',
      tintClass: AWAITING_APPROVAL_TINT_CLASS,
      barClass: AWAITING_APPROVAL_BAR_CLASS,
      showClock: true,
    });
    expect(AWAITING_APPROVAL_TINT_CLASS).toBe('bg-event-yellow-bg');
    expect(AWAITING_APPROVAL_BAR_CLASS).toBe('bg-event-yellow-border');

    let awaitingSeen = 0;
    for (const status of [...SCHEDULED_POST_STATUSES, 'paused', 'unknown-status']) {
      const style = calendarEntryStyle(status);
      if (status === 'awaiting_approval') {
        awaitingSeen += 1;
        expect(style).toEqual(awaiting);
        continue;
      }
      expect(style.showClock).toBe(false);
      expect(style.tintClass).toBe('');
      expect(style.color).not.toBe('yellow');
    }
    expect(awaitingSeen).toBe(1);
  });

  it('keeps the other statuses on their existing colors', () => {
    expect(calendarEntryStyle('published').color).toBe('green');
    expect(calendarEntryStyle('failed').color).toBe('red');
    expect(calendarEntryStyle('publishing').color).toBe('blue');
    expect(calendarEntryStyle('ready').color).toBe('gray');
    expect(calendarEntryStyle('pending').color).toBe('gray');
    expect(calendarEntryStyle('generating').color).toBe('gray');
    expect(calendarEntryStyle('cancelled').color).toBe('gray');
    expect(calendarEntryStyle('expired').color).toBe('gray');
    expect(calendarEntryStyle('paused').color).toBe('gray');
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
