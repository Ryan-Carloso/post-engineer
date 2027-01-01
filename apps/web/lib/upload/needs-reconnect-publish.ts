import 'server-only';

import { storedBreakReason } from '@/lib/account-break';
import { trackApiEvent } from '@/lib/analytics';
import { logger } from '@/lib/logger';
import type { SocialProvider } from '@/lib/providers/registry';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const PUBLISHED_DESPITE_NEEDS_RECONNECT_EVENT = 'published_despite_needs_reconnect';

const HOUR_MS = 60 * 60 * 1000;

function hoursBetween(from: number, to: number): number {
  return Math.floor((to - from) / HOUR_MS);
}

function reasonOf(metadata: unknown): string | null {
  if (typeof metadata !== 'object' || metadata === null) return null;
  return storedBreakReason((metadata as Record<string, unknown>).profileSyncFailedReason);
}

export async function reportPublishedDespiteNeedsReconnect(
  userId: string,
  provider: SocialProvider,
  accountIds: string[],
  startedAt: Date,
): Promise<void> {
  if (accountIds.length === 0) return;
  const { data, error } = await createSupabaseServiceClient()
    .from('social_accounts')
    .select('provider_account_id, account_metadata, token_expires_at, updated_at')
    .eq('user_id', userId)
    .eq('provider', provider)
    .eq('needs_reconnect', true)
    .in('provider_account_id', accountIds)
    .lt('updated_at', startedAt.toISOString());
  if (error) {
    logger.warn('[publish] reconnect flag lookup failed after publishing', { provider, reason: error.message });
    return;
  }
  for (const row of data) {
    trackApiEvent(PUBLISHED_DESPITE_NEEDS_RECONNECT_EVENT, {
      provider,
      account_id: row.provider_account_id,
      user_id: userId,
      reason: reasonOf(row.account_metadata),
      flagged_hours_at_least: hoursBetween(Date.parse(row.updated_at), startedAt.getTime()),
      expires_in_hours: row.token_expires_at === null ? null : hoursBetween(startedAt.getTime(), Date.parse(row.token_expires_at)),
    });
  }
}
