import 'server-only';

import { classifyAccountBreak } from '@/lib/account-break';
import { logger } from '@/lib/logger';
import type { SocialProvider } from '@/lib/providers/registry';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { updateSocialAccountMetadata } from '@/lib/social-accounts';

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
    const { data, error: readError } = await supabase
      .from('social_accounts')
      .select('account_metadata')
      .eq('user_id', userId)
      .eq('provider', provider)
      .eq('provider_account_id', providerAccountId)
      .maybeSingle();
    if (readError) throw new Error(readError.message);
    if (data === null) return;
    const stored = data.account_metadata;
    const metadata: Record<string, unknown> = typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? { ...stored } : {};
    if (metadata.profileSyncFailedReason === reason) return;
    await updateSocialAccountMetadata(supabase, userId, provider, providerAccountId, {
      ...metadata,
      profileSyncFailedReason: reason,
    });
  } catch (failure) {
    logger.error(
      '[ACCOUNT] Failed to record why the account broke',
      failure instanceof Error ? failure : new Error('Failed to record why the account broke'),
      { user_id: userId, provider, account_id: providerAccountId },
    );
  }
}
