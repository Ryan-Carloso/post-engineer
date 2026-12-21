import type { SocialAccountRecord } from '@/lib/social-accounts';
import type { AccountData } from '@/lib/types';
import type { PublicAccountItem } from './registry';

export interface ProviderDef<OAuth extends boolean = boolean> {
  supportsOAuthCallback: OAuth;
  toPublicAccount(record: SocialAccountRecord): PublicAccountItem;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function asOptionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' ? value : undefined;
}

export function asStatistics(value: unknown): AccountData['statistics'] {
  if (!isRecord(value)) return undefined;
  return {
    subscriberCount: asOptionalString(value.subscriberCount),
    viewCount: asOptionalString(value.viewCount),
    videoCount: asOptionalString(value.videoCount),
    hiddenSubscriberCount:
      typeof value.hiddenSubscriberCount === 'boolean'
        ? value.hiddenSubscriberCount
        : undefined,
  };
}

export function createdAtTimestamp(record: SocialAccountRecord): number {
  return new Date(record.createdAt).getTime();
}

export function lastUsedTimestamp(record: SocialAccountRecord): number {
  return record.lastUsedAt
    ? new Date(record.lastUsedAt).getTime()
    : createdAtTimestamp(record);
}

