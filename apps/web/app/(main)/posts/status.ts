import { CalendarX2, Check, Clock, Loader, Pause, TriangleAlert } from 'lucide-react';
import type { TranslationKey } from '@/lib/i18n';

export const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-line text-ink-soft',
  generating: 'bg-info-soft text-info',
  ready: 'bg-warning-soft text-warning',
  awaiting_approval: 'bg-warning-soft text-warning',
  publishing: 'bg-info-soft text-info',
  published: 'bg-success-soft text-success',
  failed: 'bg-destructive-soft text-destructive',
  expired: 'bg-line text-muted-foreground',
  paused: 'bg-sunken text-ink-soft',
  cancelled: 'bg-line text-ink-soft',
};

export const STATUS_KEY: Record<string, TranslationKey> = {
  pending: 'posts.statusPending',
  generating: 'posts.statusGenerating',
  ready: 'posts.statusScheduled',
  awaiting_approval: 'posts.statusAwaitingApproval',
  publishing: 'posts.statusPublishing',
  published: 'posts.statusPublished',
  failed: 'posts.statusFailed',
  expired: 'posts.statusExpired',
  paused: 'posts.statusPaused',
  cancelled: 'posts.statusCancelled',
};

export function slotDisplayStatus(status: string, hasAccess: boolean): string {
  if (!hasAccess && (status === 'ready' || status === 'publishing')) return 'paused';
  return status;
}

export type CalendarGroup = 'published' | 'failed' | 'expired' | 'paused' | 'inProgress' | 'awaitingApproval' | 'scheduled';

export const CALENDAR_GROUP_ORDER: readonly CalendarGroup[] = [
  'failed',
  'expired',
  'published',
  'inProgress',
  'paused',
  'awaitingApproval',
  'scheduled',
];

export type PostStatusFilter = 'all' | CalendarGroup;

export const POST_STATUS_FILTER_ORDER: readonly CalendarGroup[] = [
  'published',
  'scheduled',
  'awaitingApproval',
  'failed',
  'inProgress',
  'expired',
  'paused',
];

const IN_PROGRESS_STATUSES = new Set(['publishing']);

export function calendarGroupOf(status: string): CalendarGroup {
  if (status === 'published') return 'published';
  if (status === 'failed') return 'failed';
  if (status === 'expired') return 'expired';
  if (status === 'paused') return 'paused';
  if (status === 'awaiting_approval') return 'awaitingApproval';
  if (IN_PROGRESS_STATUSES.has(status)) return 'inProgress';
  return 'scheduled';
}

export const CALENDAR_GROUP_PILL: Record<CalendarGroup, string> = {
  failed: 'bg-destructive-soft text-destructive',
  published: 'bg-success-soft text-success',
  inProgress: 'bg-info-soft text-info',
  awaitingApproval: 'bg-warning-soft text-warning',
  scheduled: 'bg-line text-ink-soft',
  expired: 'bg-line text-muted-foreground',
  paused: 'bg-sunken text-ink-soft',
};

export const CALENDAR_GROUP_KEY: Record<CalendarGroup, TranslationKey> = {
  published: 'posts.groupPublished',
  failed: 'posts.groupFailed',
  inProgress: 'posts.groupInProgress',
  awaitingApproval: 'posts.groupAwaitingApproval',
  scheduled: 'posts.groupScheduled',
  expired: 'posts.groupExpired',
  paused: 'posts.groupPaused',
};

export const CALENDAR_GROUP_ICON: Record<CalendarGroup, typeof Check> = {
  published: Check,
  failed: TriangleAlert,
  inProgress: Loader,
  awaitingApproval: Clock,
  scheduled: Clock,
  expired: CalendarX2,
  paused: Pause,
};
