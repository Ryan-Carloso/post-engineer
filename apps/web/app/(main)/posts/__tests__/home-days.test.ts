import { describe, expect, it } from 'vitest';
import type { ScheduledSlot } from '@/lib/api';
import { attentionSlots, homeRange, needsAttention } from '../home-days';

const NOW = new Date(2030, 5, 15, 12, 0);

function at(dayOffset: number, hour = 9): string {
  return new Date(2030, 5, 15 + dayOffset, hour).toISOString();
}

function slot(id: string, overrides: Partial<ScheduledSlot> = {}): ScheduledSlot {
  return { id, scheduleId: 's1', slotAt: at(1), status: 'ready', title: id, ...overrides };
}

const ids = (slots: readonly ScheduledSlot[]): string[] => slots.map((item) => item.id);

describe('homeRange', () => {
  it('covers two weeks back and a month ahead, keyed by day', () => {
    const range = homeRange(NOW);
    expect(range).toEqual({
      key: 'home-2030-06-15',
      from: new Date(2030, 5, 1).toISOString(),
      to: new Date(2030, 6, 16).toISOString(),
    });
    expect(homeRange(new Date(2030, 5, 15, 23)).key).toBe(range.key);
  });
});

describe('attentionSlots', () => {
  it('lists the failures of the last week, newest first, and leaves older ones out', () => {
    const slots = [
      slot('old', { status: 'failed', slotAt: at(-10) }),
      slot('older', { status: 'failed', slotAt: at(-3) }),
      slot('newer', { status: 'expired', slotAt: at(-1) }),
      slot('fine'),
    ];
    expect(ids(attentionSlots(slots, NOW))).toEqual(['newer', 'older']);
  });
});

describe('needsAttention', () => {
  it('flags a post still publishing when a network reports a failure', () => {
    expect(needsAttention(slot('limit', {
      status: 'publishing',
      providerFailures: [{ provider: 'youtube', accountId: 'a', code: 'upload_limit', status: 'retrying', requiresUser: false, notice: '' }],
    }))).toBe(true);
    expect(needsAttention(slot('moving', { status: 'publishing' }))).toBe(false);
  });
});
