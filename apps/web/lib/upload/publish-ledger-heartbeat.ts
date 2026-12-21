import type { SupabaseClient } from '@supabase/supabase-js';
import { isWakeupDispatch } from '@/lib/dispatch/config';
import { logger } from '@/lib/logger';
import {
  PUBLISH_LEDGER_LEASE_SECONDS,
  logPublishLedgerClaimLost,
  publishLedgerKey,
  type PublishLedgerPartition,
} from '@/lib/upload/publish-ledger';

export const PUBLISH_LEDGER_HEARTBEAT_MS = 10 * 60 * 1000;

export interface TouchPublishLedgerInput {
  scopeKey: string;
  provider: string;
  accountId: string;
  claimToken: string;
  leaseSeconds: number;
}

export async function touchPublishLedger(
  supabase: SupabaseClient,
  input: TouchPublishLedgerInput,
): Promise<boolean> {
  const { data, error } = await supabase.rpc('touch_publish_ledger', {
    p_key: publishLedgerKey(input.scopeKey, input.provider, input.accountId),
    p_token: input.claimToken,
    p_lease_seconds: input.leaseSeconds,
  });
  if (error) {
    logger.error('[publish-ledger] touch failed', error, {
      key: publishLedgerKey(input.scopeKey, input.provider, input.accountId),
    });
    return false;
  }
  if (data !== true) {
    await logPublishLedgerClaimLost(
      supabase,
      'touch',
      publishLedgerKey(input.scopeKey, input.provider, input.accountId),
    );
    return false;
  }
  return true;
}

export function startLedgerHeartbeat(
  supabase: SupabaseClient,
  partition: PublishLedgerPartition,
): () => void {
  if (isWakeupDispatch()) return () => undefined;
  const timer = setInterval(() => {
    void Promise.all(
      partition.granted.map((granted) =>
        touchPublishLedger(supabase, {
          scopeKey: partition.scopeKey,
          provider: partition.provider,
          accountId: granted.accountId,
          claimToken: granted.claimToken,
          leaseSeconds: PUBLISH_LEDGER_LEASE_SECONDS,
        }),
      ),
    );
  }, PUBLISH_LEDGER_HEARTBEAT_MS);
  timer.unref();
  return () => clearInterval(timer);
}
