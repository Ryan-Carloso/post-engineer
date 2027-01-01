import 'server-only';

import { classifyAccountBreak, isEmailNotVerified } from '@/lib/account-break';
import { logger } from '@/lib/logger';
import type { SocialProvider } from '@/lib/providers/registry';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { updateSocialAccountMetadata } from '@/lib/social-accounts';

async function storedMetadata(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  userId: string,
  provider: SocialProvider,
  providerAccountId: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await supabase
    .from('social_accounts')
    .select('account_metadata')
    .eq('user_id', userId)
    .eq('provider', provider)
    .eq('provider_account_id', providerAccountId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (data === null) return null;
  const stored = data.account_metadata;
  return typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? { ...stored } : {};
}

function logFailure(message: string, failure: unknown, userId: string, provider: SocialProvider, accountId: string): void {
  logger.error(message, failure instanceof Error ? failure : new Error(message), {
    user_id: userId,
    provider,
    account_id: accountId,
  });
}

export async function clearEmailNotVerified(userId: string, did: string): Promise<void> {
  try {
    const supabase = createSupabaseServiceClient();
    const metadata = await storedMetadata(supabase, userId, 'bluesky', did);
    if (metadata === null || !isEmailNotVerified(metadata)) return;
    delete metadata.profileSyncFailedReason;
    await updateSocialAccountMetadata(supabase, userId, 'bluesky', did, metadata);
  } catch (failure) {
    logFailure('[ACCOUNT] Failed to clear the unverified email notice', failure, userId, 'bluesky', did);
  }
}

export async function recordAccountBreakReason(
  userId: string,
  provider: SocialProvider,
  providerAccountId: string,
  error: unknown,
): Promise<void> {
  const reason = classifyAccountBreak(error);
  if (reason === null) return;
  try {
    const supabase = createSupabaseServiceClient();
    const metadata = await storedMetadata(supabase, userId, provider, providerAccountId);
    if (metadata === null || metadata.profileSyncFailedReason === reason) return;
    await updateSocialAccountMetadata(supabase, userId, provider, providerAccountId, {
      ...metadata,
      profileSyncFailedReason: reason,
    });
  } catch (failure) {
    logFailure('[ACCOUNT] Failed to record why the account broke', failure, userId, provider, providerAccountId);
  }
}
