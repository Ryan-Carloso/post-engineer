import { UPLOAD_PENDING_CODE } from '@/lib/publisher/outcomes';
import type { AccountOutcome } from '@/lib/publisher/types';
import type {
  LedgerClaimIntent,
  LedgerClaimIntents,
  LedgerGranted,
} from '@/lib/upload/ledger-contract';
import type { RenewPublishLedgerInput } from '@/lib/upload/publish-ledger-renewal';
import { PUBLISH_PROCESSING_CODE } from '@/lib/upload/remote-work';

export type RenewLedger = (input: RenewPublishLedgerInput) => Promise<unknown>;

function parkedForHop(outcome: AccountOutcome): boolean {
  return outcome.uploadState !== undefined || outcome.pendingRemote !== undefined;
}

function claimStillOpen(outcome: AccountOutcome): boolean {
  return outcome.code === UPLOAD_PENDING_CODE || outcome.code === PUBLISH_PROCESSING_CODE;
}

function networkNeverAskedToPublish(outcome: AccountOutcome): boolean {
  if (outcome.uploadState !== undefined) return true;
  return outcome.pendingRemote !== undefined && outcome.pendingRemote.stage !== 'finishing';
}

function ledgerIntentOf(outcome: AccountOutcome): LedgerClaimIntent | null {
  if (outcome.ledgerClaim !== undefined) return { previousToken: outcome.ledgerClaim.claimToken };
  return networkNeverAskedToPublish(outcome) ? { reclaim: true } : null;
}

export function ledgerIntentsOf(started: AccountOutcome[]): LedgerClaimIntents {
  const intents: LedgerClaimIntents = {};
  for (const outcome of started) {
    const intent = ledgerIntentOf(outcome);
    if (intent !== null) intents[outcome.accountId] = intent;
  }
  return intents;
}

export function rememberLedgerClaims(started: AccountOutcome[], claims: LedgerGranted[] | undefined): void {
  if (claims === undefined || claims.length === 0) return;
  const byAccount = new Map(claims.map((claim) => [claim.accountId, claim]));
  for (const outcome of started) {
    const claim = byAccount.get(outcome.accountId);
    if (claim === undefined || !parkedForHop(outcome)) continue;
    outcome.ledgerClaim = { scopeKey: claim.scopeKey, claimToken: claim.claimToken };
  }
}

export async function renewParkedClaims(
  started: AccountOutcome[],
  renew: RenewLedger | undefined,
  now: Date,
): Promise<void> {
  if (renew === undefined) return;
  for (const outcome of started) {
    const claim = outcome.ledgerClaim;
    if (claim === undefined || outcome.retryAt === null || !claimStillOpen(outcome)) continue;
    const until = new Date(outcome.retryAt);
    if (Number.isNaN(until.getTime())) continue;
    await renew({
      scopeKey: claim.scopeKey,
      provider: outcome.provider,
      accountId: outcome.accountId,
      claimToken: claim.claimToken,
      until,
      now,
    });
  }
}
