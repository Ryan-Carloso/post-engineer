import { describe, expect, it, vi } from 'vitest';
import {
  bucketByDay,
  buildMonthGrid,
  countMonthPosts,
  dayKey,
  gridRange,
  isDayKey,
  monthWeeks,
  weekFrom,
} from '../calendar-days';
import { calendarGroupOf, statusKey, statusStyle } from '../status';

describe('day bucketing timezone (viewer browser timezone)', () => {
  const slot = { slotAt: '2026-11-02T02:30:00.000Z' };

  it('puts a 23:30 local post on the local day, not the UTC day', () => {
    expect([...bucketByDay([slot], 'America/Sao_Paulo').keys()]).toEqual(['2026-11-01']);
  });

  it('moves the same instant to the next day for a viewer ahead of UTC', () => {
    expect([...bucketByDay([slot], 'Asia/Tokyo').keys()]).toEqual(['2026-11-02']);
  });

  it('keeps 00:30 local on the new day', () => {
    expect([...bucketByDay([{ slotAt: '2026-11-02T03:30:00.000Z' }], 'America/Sao_Paulo').keys()]).toEqual(['2026-11-02']);
  });

  it('formats keys with zero padding', () => {
    expect(dayKey(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('uses the runtime timezone when the caller does not pass one', () => {
    const date = new Date(2026, 0, 5, 12);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(dayKey(date)).toBe(dayKey(date, zone));
  });


  it('reuses one formatter per timezone across many days', () => {
    const spy = vi.spyOn(Intl, 'DateTimeFormat');
    for (let day = 0; day < 400; day += 1) {
      dayKey(new Date(2026, 0, 1, 12 + (day % 12)), 'America/Sao_Paulo');
    }
    expect(spy.mock.calls.length).toBeLessThanOrEqual(1);
    spy.mockRestore();
  });
});

describe('buildMonthGrid', () => {
  it('is always 6 weeks of 7 days starting on the locale first weekday', () => {
    const sunday = buildMonthGrid(2030, 5, 0);
    expect(sunday).toHaveLength(6);
    expect(sunday.every((week) => week.length === 7)).toBe(true);
    expect(sunday[0][0].date.getDay()).toBe(0);
    expect(sunday[0][6].key).toBe('2030-06-01');

    const monday = buildMonthGrid(2030, 5, 1);
    expect(monday[0][0].date.getDay()).toBe(1);
    expect(monday[0][5].key).toBe('2030-06-01');
  });

  it('flags only the days of the displayed month as in-month', () => {
    const days = buildMonthGrid(2030, 5, 0).flat();
    expect(days.filter((day) => day.inMonth)).toHaveLength(30);
  });

  it('spans well under the 62-day API range cap', () => {
    const { from, to } = gridRange(buildMonthGrid(2030, 5, 0));
    expect((new Date(to).getTime() - new Date(from).getTime()) / 86_400_000).toBeLessThanOrEqual(43);
  });

  it('covers every day of the month inside [from, to)', () => {
    const grid = buildMonthGrid(2030, 11, 0);
    const { from, to } = gridRange(grid);
    expect(new Date(from).getTime()).toBeLessThanOrEqual(new Date(2030, 11, 1).getTime());
    expect(new Date(to).getTime()).toBeGreaterThan(new Date(2030, 11, 31, 23, 59).getTime());
  });
});

describe('calendar groups', () => {
  it('maps every real slot status to a group', () => {
    expect(calendarGroupOf('publishing')).toBe('scheduled');
    expect(calendarGroupOf('ready')).toBe('scheduled');
    expect(calendarGroupOf('published')).toBe('published');
    expect(calendarGroupOf('failed')).toBe('failed');
  });

  it('treats an unknown status as scheduled, never as published', () => {
    expect(calendarGroupOf('something-new')).toBe('scheduled');
  });
});

describe('calendar vocabulary', () => {
  it('marks a failure in red', () => {
    expect(statusStyle('failed')).toBe('bg-destructive-soft text-destructive');
  });

  it('calls a ready post scheduled on the detail page', () => {
    expect(statusKey('ready')).toBe('posts.groupScheduled');
    expect(statusKey('publishing')).toBe('posts.groupScheduled');
  });
});

describe('weekFrom', () => {
  it('runs seven days from the given one, across a month end', () => {
    expect(weekFrom('2030-06-28').map((day) => day.key)).toEqual([
      '2030-06-28', '2030-06-29', '2030-06-30', '2030-07-01', '2030-07-02', '2030-07-03', '2030-07-04',
    ]);
  });
});

describe('monthWeeks', () => {
  it('drops only the weeks without a day of the month', () => {
    expect(monthWeeks(buildMonthGrid(2026, 1, 0))).toHaveLength(4);
    expect(monthWeeks(buildMonthGrid(2026, 11, 0))).toHaveLength(5);
    expect(monthWeeks(buildMonthGrid(2030, 5, 0))).toHaveLength(6);
  });
});

describe('isDayKey', () => {
  it('accepts only a real calendar day', () => {
    expect(isDayKey('2030-06-15')).toBe(true);
    expect(['2030-02-31', '2030-6-1', 'today', ''].some((value) => isDayKey(value))).toBe(false);
    expect(isDayKey(null)).toBe(false);
  });
});

describe('countMonthPosts', () => {
  it("counts only the posts on the month's own days", () => {
    const byDay = new Map<string, unknown[]>([
      ['2030-06-30', [1]],
      ['2030-07-01', [1, 2]],
      ['2030-07-31', [1]],
      ['2030-08-01', [1]],
    ]);
    expect(countMonthPosts(byDay, 2030, 6)).toBe(3);
    expect(countMonthPosts(byDay, 2030, 8)).toBe(0);
  });
});
