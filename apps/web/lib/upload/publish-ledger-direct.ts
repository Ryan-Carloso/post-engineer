import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SocialProvider } from '@/lib/providers/registry';
import {
  parseLedgerClaim,
  recordPublishAttempt,
  publishLedgerClaimLeaseSeconds,
  publishLedgerKey,
  type PublishLedgerClaim,
} from '@/lib/upload/publish-ledger';

export interface DirectPublishAccount {
  provider: SocialProvider;
  accountId: string;
}

export type DirectPublishClaims =
  | {
    outcome: 'claimed';
    claimOf: (account: DirectPublishAccount) => PublishLedgerClaim;
    release: () => Promise<void>;
  }
  | { outcome: 'monthly_limit_reached'; limit: number; published: number };

interface DirectClaimAnswer {
  outcome?: unknown;
  claims?: unknown;
  monthly_published_posts?: unknown;
}

export async function claimDirectPublish(
  supabase: SupabaseClient,
  scopeKey: string,
  userId: string,
  accounts: DirectPublishAccount[],
  monthlyLimit: number | null,
): Promise<DirectPublishClaims> {
  const requested = accounts.map((account) => ({
    key: publishLedgerKey(scopeKey, account.provider, account.accountId),
    provider: account.provider,
    account_id: account.accountId,
    token: randomUUID(),
  }));
  const { data, error } = await supabase.rpc('claim_direct_publish', {
    p_user_id: userId,
    p_lease_seconds: publishLedgerClaimLeaseSeconds(),
    p_monthly_limit: monthlyLimit,
    p_claims: requested,
  });
  if (error) throw new Error(`claim_direct_publish failed: ${error.message}`);
  const answer = data as DirectClaimAnswer | null;
  if (
    answer?.outcome === 'monthly_limit_reached' &&
    monthlyLimit !== null &&
    typeof answer.monthly_published_posts === 'number'
  ) {
    return { outcome: 'monthly_limit_reached', limit: monthlyLimit, published: answer.monthly_published_posts };
  }
  const results = answer?.claims;
  if (answer?.outcome !== 'claimed' || !Array.isArray(results) || results.length !== requested.length) {
    throw new Error('claim_direct_publish returned a malformed answer');
  }
  const release = async (): Promise<void> => {
    const held = requested.filter((_, index) => (results[index] as DirectClaimAnswer | null)?.outcome === 'claimed');
    await Promise.all(held.map((item) => recordPublishAttempt(supabase, {
      scopeKey,
      provider: item.provider,
      accountId: item.account_id,
      claimToken: item.token,
      accountResult: { accountId: item.account_id, success: false, error: 'claim phase failed', errorCode: 'transient' },
    })));
  };
  const claims = new Map<string, PublishLedgerClaim>();
  try {
    requested.forEach((item, index) => claims.set(item.key, parseLedgerClaim(results[index], item.token, item.account_id)));
  } catch (parseError) {
    await release();
    throw parseError;
  }
  return {
    outcome: 'claimed',
    release,
    claimOf: ({ provider, accountId }) => {
      const claim = claims.get(publishLedgerKey(scopeKey, provider, accountId));
      if (claim === undefined) throw new Error('claim_direct_publish returned no claim for an account');
      return claim;
    },
  };
}
