import type { TranslationKey } from '@/lib/i18n';

export type CalendarGroup = 'published' | 'failed' | 'scheduled';

export function calendarGroupOf(status: string): CalendarGroup {
  if (status === 'published') return 'published';
  if (status === 'failed' || status === 'expired') return 'failed';
  return 'scheduled';
}

export type PostStatusFilter = 'all' | CalendarGroup;

export const POST_STATUS_FILTER_ORDER: readonly CalendarGroup[] = ['published', 'scheduled', 'failed'];

const CALENDAR_GROUP_PILL: Record<CalendarGroup, string> = {
  failed: 'bg-destructive-soft text-destructive',
  published: 'bg-success-soft text-success',
  scheduled: 'bg-line text-ink-soft',
};

export const CALENDAR_GROUP_KEY: Record<CalendarGroup, TranslationKey> = {
  published: 'posts.groupPublished',
  failed: 'posts.groupFailed',
  scheduled: 'posts.groupScheduled',
};

export function statusStyle(status: string): string {
  return CALENDAR_GROUP_PILL[calendarGroupOf(status)];
}

export function statusKey(status: string): TranslationKey {
  return status === 'cancelled' ? 'posts.statusCancelled' : CALENDAR_GROUP_KEY[calendarGroupOf(status)];
}
