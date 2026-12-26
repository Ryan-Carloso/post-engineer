import { describe, expect, it } from 'vitest';
import type { ScheduledSlot } from '@/lib/api';
import { homeModel, homeRange, shownAt } from '../home-days';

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

describe('shownAt', () => {
  it('uses the real publish time once a post is live', () => {
    expect(shownAt(slot('a', { status: 'published', publishedAt: at(0, 10) }))).toBe(at(0, 10));
    expect(shownAt(slot('b', { publishedAt: at(0, 10) }))).toBe(at(1));
  });
});

describe('homeModel', () => {
  it('groups what is waiting by day, soonest first', () => {
    const model = homeModel([slot('later', { slotAt: at(2) }), slot('noon', { slotAt: at(1, 12) }), slot('morning', { slotAt: at(1, 8) })], NOW);
    expect(model.days.map((day) => [day.key, ids(day.slots)])).toEqual([
      ['2030-06-16', ['morning', 'noon']],
      ['2030-06-17', ['later']],
    ]);
    expect(model.next?.id).toBe('morning');
  });

  it('puts failures of the last week under attention, newest first, and leaves older ones out', () => {
    const model = homeModel([
      slot('old', { status: 'failed', slotAt: at(-10) }),
      slot('older', { status: 'failed', slotAt: at(-3) }),
      slot('newer', { status: 'expired', slotAt: at(-1) }),
    ], NOW);
    expect(ids(model.attention)).toEqual(['newer', 'older']);
    expect(model.days).toEqual([]);
  });

  it('moves a post still publishing to attention when a network reports a failure', () => {
    const model = homeModel([slot('limit', {
      status: 'publishing',
      slotAt: at(0),
      providerFailures: [{ provider: 'youtube', accountId: 'a', code: 'upload_limit', status: 'retrying', requiresUser: false, notice: '' }],
    })], NOW);
    expect(ids(model.attention)).toEqual(['limit']);
    expect(model.next).toBeNull();
  });

  it('keeps the six most recently published posts and no cancelled post', () => {
    const published = Array.from({ length: 8 }, (_, index) => slot(`p${index}`, { status: 'published', slotAt: at(-8 + index), publishedAt: at(-8 + index) }));
    const model = homeModel([...published, slot('gone', { status: 'cancelled' })], NOW);
    expect(ids(model.recent)).toEqual(['p7', 'p6', 'p5', 'p4', 'p3', 'p2']);
    expect(model.days).toEqual([]);
  });
});
