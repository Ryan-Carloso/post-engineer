import { HttpStatusError } from '@/lib/errors';
import { SLOT_STATUSES, type SlotStatus } from '@/lib/contracts/slot-lifecycle';
import type { PublishLink } from '@/lib/publish-links';
import type { PublishProviderFailure, PublishUserNotice } from '@/lib/publish-user-notice';
import { narrowSlotMedia, type SlotMedia } from '@/lib/slot-detail';

export const SCHEDULED_POST_STATUSES = SLOT_STATUSES;

type ScheduledPostStatus = SlotStatus;

export interface SlotTargetLeg {
  provider: string;
  accountId: string;
}

export interface AttentionDismissal {
  slotId: string;
  provider: string;
  accountId: string;
  code: string;
}

export interface SlotSchedule {
  personaId: string | null;
  providers: string[];
  accountIds: string[];
}

export interface ScheduledSlot {
  id: string;
  scheduleId: string;
  schedule?: SlotSchedule | null;
  slotAt: string;
  status: ScheduledPostStatus;
  title: string | null;
  description?: string | null;
  media?: SlotMedia | null;
  mediaRef?: string | null;
  error?: string | null;
  publishedAt?: string | null;
  userNotices?: PublishUserNotice[];
  providerFailures?: PublishProviderFailure[];
  publishLinks?: PublishLink[];
  targetLegs?: SlotTargetLeg[];
}

export interface SlotRow {
  id: string;
  schedule_id: string;
  schedule?: SlotSchedule | null;
  slot_at: string;
  status: ScheduledPostStatus;
  title: string | null;
  description?: string | null;
  media?: SlotMedia | null;
  mediaRef?: string | null;
  error?: string | null;
  published_at?: string | null;
  userNotices?: PublishUserNotice[];
  providerFailures?: PublishProviderFailure[];
  publishLinks?: PublishLink[];
  targetLegs?: SlotTargetLeg[];
}

interface ScheduleStatusPayload {
  success: boolean;
  upcoming?: SlotRow[];
  recent?: SlotRow[];
  hasAnyPost?: boolean;
  hasPublishing?: boolean;
}

function narrowPublishLinks(value: unknown): PublishLink[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const links: PublishLink[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.provider !== 'string' || typeof record.url !== 'string') continue;
    const accountId = typeof record.accountId === 'string' && record.accountId !== '' ? record.accountId : undefined;
    links.push({
      provider: record.provider as PublishLink['provider'],
      url: record.url,
      ...(accountId === undefined ? {} : { accountId }),
    });
  }
  return links;
}

function narrowTargetLegs(value: unknown): SlotTargetLeg[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const legs: SlotTargetLeg[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (typeof record.provider !== 'string' || record.provider === '') continue;
    legs.push({ provider: record.provider, accountId: typeof record.accountId === 'string' ? record.accountId : '' });
  }
  return legs;
}

export function mapSlot(row: SlotRow): ScheduledSlot {
  return {
    id: row.id,
    scheduleId: row.schedule_id,
    schedule: row.schedule,
    slotAt: row.slot_at,
    status: row.status,
    title: row.title,
    description: row.description ?? null,
    media: narrowSlotMedia(row.media),
    mediaRef: typeof row.mediaRef === 'string' && row.mediaRef !== '' ? row.mediaRef : null,
    error: row.error,
    publishedAt: row.published_at,
    userNotices: row.userNotices,
    providerFailures: row.providerFailures,
    publishLinks: narrowPublishLinks(row.publishLinks),
    targetLegs: narrowTargetLegs(row.targetLegs),
  };
}

export async function fetchScheduleStatus(limit?: number): Promise<{
  upcoming: ScheduledSlot[];
  recent: ScheduledSlot[];
  hasAnyPost: boolean;
  hasPublishing?: boolean;
}> {
  const params = new URLSearchParams({ mediaUrls: 'false' });
  if (typeof limit === 'number') params.set('limit', String(limit));
  const response = await fetch(`/api/schedule/status?${params.toString()}`);
  const data: ScheduleStatusPayload | null = await response.json().catch(() => null);
  if (!response.ok || !data?.success) throw new HttpStatusError('Failed to fetch schedule status', response.status);
  const upcoming = (data.upcoming ?? []).map(mapSlot);
  const recent = (data.recent ?? []).map(mapSlot);
  return {
    upcoming,
    recent,
    hasAnyPost: data.hasAnyPost ?? (upcoming.length > 0 || recent.length > 0),
    hasPublishing: data.hasPublishing === true,
  };
}
