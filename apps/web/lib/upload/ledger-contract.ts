import { z } from 'zod';

const ledgerClaimSchema = z.object({
  scopeKey: z.string().min(1).max(200),
  claimToken: z.string().min(1).max(200),
});

export type LedgerClaim = z.infer<typeof ledgerClaimSchema>;

export function parseLedgerClaim(value: unknown): LedgerClaim | null {
  const parsed = ledgerClaimSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export interface LedgerClaimIntent {
  previousToken?: string;
  reclaim?: boolean;
}

export type LedgerClaimIntents = Record<string, LedgerClaimIntent>;

export function slotPublishScopeKey(slotId: string, videoName: string): string {
  return `slot:${slotId}:video:${videoName}`;
}

export interface LedgerGranted {
  accountId: string;
  claimToken: string;
  scopeKey: string;
}
