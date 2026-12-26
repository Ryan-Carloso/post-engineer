import type { ScheduledSlot } from '@/lib/api';
import { dayKey } from './calendar-days';
import { visibleFailures } from './[id]/post-failure-notice';
import { calendarGroupOf } from './status';

const ATTENTION_DAYS = 7;
const PAST_DAYS = 14;
const FUTURE_DAYS = 31;

export interface HomeRange {
  key: string;
  from: string;
  to: string;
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

export function needsAttention(slot: ScheduledSlot): boolean {
  if (calendarGroupOf(slot.status) === 'failed') return true;
  return visibleFailures(slot.providerFailures, slot.userNotices).length > 0 || (slot.userNotices?.length ?? 0) > 0;
}

export function attentionSlots(slots: readonly ScheduledSlot[], now: Date): ScheduledSlot[] {
  const from = startOfDay(now, -ATTENTION_DAYS).getTime();
  return slots
    .filter((slot) => needsAttention(slot) && new Date(slot.slotAt).getTime() >= from)
    .sort((a, b) => b.slotAt.localeCompare(a.slotAt));
}
