import { describe, expect, it } from 'vitest';
import {
  CALENDAR_GROUP_KEY,
  POST_STATUS_FILTER_ORDER,
  calendarGroupOf,
  statusKey,
  statusStyle,
  type CalendarGroup,
} from '../status';
import { SLOT_STATUSES } from '@/lib/contracts/slot-lifecycle';

const CALENDAR_GROUPS: readonly CalendarGroup[] = [
  'published',
  'failed',
  'scheduled',
];

describe('every slot status is presentable', () => {
  it('has a label of its own, so no status falls back to another', () => {
    for (const status of SLOT_STATUSES) {
      expect(statusKey(status), `label for ${status}`).toBeTypeOf('string');
    }
  });

  it('has a pill style of its own', () => {
    for (const status of SLOT_STATUSES) {
      expect(statusStyle(status), `statusStyle for ${status}`).toBeTypeOf('string');
    }
  });

  it('lands in a declared calendar group', () => {
    for (const status of SLOT_STATUSES) {
      expect(CALENDAR_GROUPS).toContain(calendarGroupOf(status));
    }
  });
});

describe('every calendar group is fully described', () => {
  it('is offered as a status filter exactly once', () => {
    expect([...POST_STATUS_FILTER_ORDER].sort()).toEqual([...CALENDAR_GROUPS].sort());
    expect(new Set(POST_STATUS_FILTER_ORDER).size).toBe(POST_STATUS_FILTER_ORDER.length);
  });

  it('has a key', () => {
    for (const group of CALENDAR_GROUPS) {
      expect(CALENDAR_GROUP_KEY[group], `CALENDAR_GROUP_KEY for ${group}`).toBeTypeOf('string');
    }
  });
});
