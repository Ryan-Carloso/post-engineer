import type { SupabaseClient } from '@supabase/supabase-js';

import { PUBLISH_LEDGER_LEASE_SECONDS } from '@/lib/upload/publish-ledger';
import { touchPublishLedger } from '@/lib/upload/publish-ledger-heartbeat';

export function renewalLeaseSeconds(until: Date, now: Date): number {
  const wait = Math.ceil((until.getTime() - now.getTime()) / 1000);
  return Math.max(wait, 0) + PUBLISH_LEDGER_LEASE_SECONDS;
}

export interface RenewPublishLedgerInput {
  scopeKey: string;
  provider: string;
  accountId: string;
  claimToken: string;
  until: Date;
  now: Date;
}

export function renewPublishLedger(
  supabase: SupabaseClient,
  input: RenewPublishLedgerInput,
): Promise<boolean> {
  return touchPublishLedger(supabase, {
    scopeKey: input.scopeKey,
    provider: input.provider,
    accountId: input.accountId,
    claimToken: input.claimToken,
    leaseSeconds: renewalLeaseSeconds(input.until, input.now),
  });
}
