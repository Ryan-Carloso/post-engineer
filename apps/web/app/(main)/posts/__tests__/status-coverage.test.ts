import { describe, expect, it } from 'vitest';
import {
  CALENDAR_GROUP_ICON,
  CALENDAR_GROUP_KEY,
  CALENDAR_GROUP_PILL,
  CALENDAR_GROUP_ORDER,
  POST_STATUS_FILTER_ORDER,
  STATUS_KEY,
  STATUS_STYLE,
  calendarGroupOf,
  type CalendarGroup,
} from '../status';
import { SLOT_STATUSES } from '@/lib/contracts/slot-lifecycle';

const CALENDAR_GROUPS: readonly CalendarGroup[] = [
  'published',
  'failed',
  'expired',
  'paused',
  'inProgress',
  'awaitingApproval',
  'scheduled',
];

describe('every slot status is presentable', () => {
  it('has a label of its own, so no status falls back to another', () => {
    for (const status of SLOT_STATUSES) {
      expect(STATUS_KEY[status], `posts.status* label for ${status}`).toBeTypeOf('string');
    }
  });

  it('has a pill style of its own', () => {
    for (const status of SLOT_STATUSES) {
      expect(STATUS_STYLE[status], `STATUS_STYLE for ${status}`).toBeTypeOf('string');
    }
  });

  it('lands in a declared calendar group', () => {
    for (const status of SLOT_STATUSES) {
      expect(CALENDAR_GROUPS).toContain(calendarGroupOf(status));
    }
  });
});

describe('every calendar group is fully described', () => {
  it('is in the legend order exactly once', () => {
    expect([...CALENDAR_GROUP_ORDER].sort()).toEqual([...CALENDAR_GROUPS].sort());
    expect(new Set(CALENDAR_GROUP_ORDER).size).toBe(CALENDAR_GROUP_ORDER.length);
  });

  it('is offered as a status filter exactly once', () => {
    expect(new Set(POST_STATUS_FILTER_ORDER).size).toBe(POST_STATUS_FILTER_ORDER.length);
    for (const group of POST_STATUS_FILTER_ORDER) expect(CALENDAR_GROUPS).toContain(group);
  });

  it('has a key, a pill and an icon', () => {
    for (const group of CALENDAR_GROUPS) {
      expect(CALENDAR_GROUP_KEY[group], `CALENDAR_GROUP_KEY for ${group}`).toBeTypeOf('string');
      expect(CALENDAR_GROUP_PILL[group], `CALENDAR_GROUP_PILL for ${group}`).toBeTypeOf('string');
      expect(CALENDAR_GROUP_ICON[group], `CALENDAR_GROUP_ICON for ${group}`).toBeDefined();
    }
  });
});
