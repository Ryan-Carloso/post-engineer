import type { ScheduledSlot } from '@/lib/api';
import { dayKey } from './calendar-days';
import { visibleFailures } from './[id]/post-failure-notice';
import { calendarGroupOf } from './status';

const ATTENTION_DAYS = 7;
const PAST_DAYS = 14;
const FUTURE_DAYS = 31;
const RECENT_LIMIT = 6;

export interface HomeRange {
  key: string;
  from: string;
  to: string;
}

interface HomeDay {
  key: string;
  slots: ScheduledSlot[];
}

export interface HomeModel {
  attention: ScheduledSlot[];
  days: HomeDay[];
  next: ScheduledSlot | null;
  recent: ScheduledSlot[];
}

function startOfDay(now: Date, offset: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
}

export function homeRange(now: Date): HomeRange {
  return {
    key: `home-${dayKey(now)}`,
    from: startOfDay(now, -PAST_DAYS).toISOString(),
    to: startOfDay(now, FUTURE_DAYS).toISOString(),
  };
}

export function shownAt(slot: ScheduledSlot): string {
  return slot.status === 'published' && slot.publishedAt ? slot.publishedAt : slot.slotAt;
}

function needsAttention(slot: ScheduledSlot): boolean {
  if (calendarGroupOf(slot.status) === 'failed') return true;
  return visibleFailures(slot.providerFailures, slot.userNotices).length > 0 || (slot.userNotices?.length ?? 0) > 0;
}

export function homeModel(slots: readonly ScheduledSlot[], now: Date): HomeModel {
  const attentionFrom = startOfDay(now, -ATTENTION_DAYS).toISOString();
  const ascending = [...slots].sort((a, b) => a.slotAt.localeCompare(b.slotAt));
  const attention = ascending.filter((slot) => needsAttention(slot) && new Date(slot.slotAt).toISOString() >= attentionFrom).reverse();
  const waiting = ascending.filter((slot) => calendarGroupOf(slot.status) === 'scheduled' && slot.status !== 'cancelled' && !needsAttention(slot));
  const days = new Map<string, ScheduledSlot[]>();
  for (const slot of waiting) {
    const key = dayKey(new Date(slot.slotAt));
    const day = days.get(key);
    if (day === undefined) days.set(key, [slot]);
    else day.push(slot);
  }
  return {
    attention,
    days: [...days].map(([key, daySlots]) => ({ key, slots: daySlots })),
    next: waiting[0] ?? null,
    recent: ascending
      .filter((slot) => slot.status === 'published' && !needsAttention(slot))
      .sort((a, b) => shownAt(b).localeCompare(shownAt(a)))
      .slice(0, RECENT_LIMIT),
  };
}
