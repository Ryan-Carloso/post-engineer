import type { ScheduledSlot } from '@/lib/api';
import type { Locale } from '@/lib/i18n';

export interface CalendarDay {
  key: string;
  date: Date;
  inMonth: boolean;
}

export const FIRST_WEEKDAY: Record<Locale, 0 | 1> = { pt: 0, en: 0 };

export const WEEK_LENGTH = 7;

export const INTL_TAG: Record<Locale, string> = { pt: 'pt-BR', en: 'en-US' };

const pad = (value: number): string => String(value).padStart(2, '0');

const dayKeyFormatters = new Map<string, Intl.DateTimeFormat>();

function dayKeyFormatter(timeZone: string): Intl.DateTimeFormat {
  const cached = dayKeyFormatters.get(timeZone);
  if (cached !== undefined) return cached;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  dayKeyFormatters.set(timeZone, formatter);
  return formatter;
}

export function dayKey(date: Date, timeZone?: string): string {
  if (timeZone === undefined) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  const parts = dayKeyFormatter(timeZone).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function dateFromKey(key: string): Date {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function monthKey(year: number, month: number): string {
  return `${year}-${pad(month + 1)}`;
}

export function buildMonthGrid(year: number, month: number, firstWeekday: 0 | 1): CalendarDay[][] {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() - firstWeekday + 7) % 7;
  const start = addDays(first, -offset);
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (_, index) => {
      const date = addDays(start, week * 7 + index);
      return { key: dayKey(date), date, inMonth: date.getMonth() === month };
    }),
  );
}

export function gridRange(grid: CalendarDay[][]): { from: string; to: string } {
  const first = grid[0][0].date;
  const last = grid[grid.length - 1][6].date;
  return { from: first.toISOString(), to: addDays(last, 1).toISOString() };
}

export function bucketByDay<T extends Pick<ScheduledSlot, 'slotAt'>>(slots: T[], timeZone?: string): Map<string, T[]> {
  const buckets = new Map<string, T[]>();
  for (const slot of slots) {
    const key = dayKey(new Date(slot.slotAt), timeZone);
    const list = buckets.get(key);
    if (list) list.push(slot);
    else buckets.set(key, [slot]);
  }
  return buckets;
}

export function countMonthPosts(slotsByDay: Map<string, unknown[]>, year: number, month: number): number {
  const prefix = `${monthKey(year, month)}-`;
  let count = 0;
  for (const [key, slots] of slotsByDay) if (key.startsWith(prefix)) count += slots.length;
  return count;
}

export function weekFrom(startKey: string): CalendarDay[] {
  const start = dateFromKey(startKey);
  return Array.from({ length: WEEK_LENGTH }, (_, index) => {
    const date = addDays(start, index);
    return { key: dayKey(date), date, inMonth: true };
  });
}

export function monthWeeks(grid: CalendarDay[][]): CalendarDay[][] {
  return grid.filter((week) => week.some((day) => day.inMonth));
}

export function isDayKey(value: string | null): value is string {
  if (value === null || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return dayKey(dateFromKey(value)) === value;
}

export interface PersonaPhoto {
  avatarUrl?: string;
  photoUrl?: string;
  name: string;
}
