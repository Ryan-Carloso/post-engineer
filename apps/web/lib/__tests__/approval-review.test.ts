import { describe, it, expect } from 'vitest';
import type { ScheduledSlot } from '@/lib/api';
import { orderReviewSlots, reviewSecondsLeft } from '../approval-review';

function slot(id: string): ScheduledSlot {
  return {
    id,
    scheduleId: 's1',
    slotAt: '2026-12-01T10:00:00.000Z',
    status: 'awaiting_approval',
    title: id,
  };
}

describe('orderReviewSlots', () => {
  it('keeps the queue order when nothing was skipped', () => {
    const slots = [slot('a'), slot('b'), slot('c')];

    expect(orderReviewSlots(slots, []).map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });

  it('moves skipped cards after the untouched ones in skip order', () => {
    const slots = [slot('a'), slot('b'), slot('c')];

    expect(orderReviewSlots(slots, ['b']).map((item) => item.id)).toEqual(['a', 'c', 'b']);
    expect(orderReviewSlots(slots, ['b', 'a']).map((item) => item.id)).toEqual(['c', 'b', 'a']);
  });

  it('drops skipped ids that are no longer in the queue', () => {
    const slots = [slot('a')];

    expect(orderReviewSlots(slots, ['gone', 'a']).map((item) => item.id)).toEqual(['a']);
  });
});

describe('reviewSecondsLeft', () => {
  it('rounds up so the toast starts at the full window', () => {
    expect(reviewSecondsLeft(10_000, 5_000)).toBe(5);
    expect(reviewSecondsLeft(10_000, 5_250)).toBe(5);
    expect(reviewSecondsLeft(10_000, 9_001)).toBe(1);
  });

  it('never reports a negative countdown', () => {
    expect(reviewSecondsLeft(10_000, 12_000)).toBe(0);
  });
});
