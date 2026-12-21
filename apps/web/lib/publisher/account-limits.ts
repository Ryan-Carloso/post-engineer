import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
} from '@/lib/contracts/videos';
import type { SocialProvider } from '@/lib/contracts/providers';

export interface AccountPublishLimits {
  maxTextChars: number | null;
  maxImageBytes: number;
  maxVideoBytes: number;
}

export function accountLimitKey(provider: SocialProvider, accountId: string): string {
  return `${provider}:${accountId}`;
}

const DEFAULT_ACCOUNT_PUBLISH_LIMITS: AccountPublishLimits = {
  maxTextChars: null,
  maxImageBytes: MAX_IMAGE_UPLOAD_BYTES,
  maxVideoBytes: MAX_VIDEO_UPLOAD_BYTES,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonNegativeInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function productCap(value: number, cap: number): number {
  return Math.min(value, cap);
}

export function accountPublishLimitsOf(metadata: unknown): AccountPublishLimits {
  if (!isRecord(metadata)) return { ...DEFAULT_ACCOUNT_PUBLISH_LIMITS };
  const raw = isRecord(metadata.publishLimits) ? metadata.publishLimits : null;
  if (raw === null) return { ...DEFAULT_ACCOUNT_PUBLISH_LIMITS };
  const maxTextChars = nonNegativeInteger(raw.maxTextChars);
  const maxImageBytes = nonNegativeInteger(raw.maxImageBytes);
  const maxVideoBytes = nonNegativeInteger(raw.maxVideoBytes);
  return {
    maxTextChars,
    maxImageBytes:
      maxImageBytes === null
        ? MAX_IMAGE_UPLOAD_BYTES
        : productCap(maxImageBytes, MAX_IMAGE_UPLOAD_BYTES),
    maxVideoBytes:
      maxVideoBytes === null
        ? MAX_VIDEO_UPLOAD_BYTES
        : productCap(maxVideoBytes, MAX_VIDEO_UPLOAD_BYTES),
  };
}

export interface LoadAccountPublishLimitsInput {
  supabase: SupabaseClient;
  userId: string;
  provider: SocialProvider;
  accountIds: readonly string[];
}

export async function loadAccountPublishLimits(input: LoadAccountPublishLimitsInput): Promise<Record<string, AccountPublishLimits>> {
  const ids = [...new Set(input.accountIds.filter((id) => typeof id === 'string' && id.trim() !== ''))];
  const limitsById: Record<string, AccountPublishLimits> = {};
  if (ids.length === 0) return limitsById;
  const { data, error } = await input.supabase
    .from('social_accounts')
    .select('provider_account_id, account_metadata')
    .eq('user_id', input.userId)
    .eq('provider', input.provider)
    .in('provider_account_id', ids);
  if (error) {
    throw new Error(`Failed to load ${input.provider} account limits: ${error.message}`);
  }
  const found = new Map<string, unknown>();
  if (data !== null && data !== undefined) {
    for (const row of data) {
      if (!isRecord(row)) continue;
      const accountId = row.provider_account_id;
      if (typeof accountId !== 'string') continue;
      found.set(accountId, row.account_metadata);
    }
  }
  for (const id of ids) {
    limitsById[id] = accountPublishLimitsOf(found.get(id));
  }
  return limitsById;
}
