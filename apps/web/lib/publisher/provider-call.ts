import {
  PUBLISH_CALL_TIMEOUT_MS,
  WAKEUP_CALL_DEADLINE_MS,
  WAKEUP_WORK_BUDGET_MS,
} from '@/lib/publisher/constants';
import type { AccountOutcome, PublishSlot } from '@/lib/publisher/types';
import type { ProviderPlan } from '@/lib/publisher/plan';
import type { PersistOutcomes, PublishFn, PublishWait } from '@/lib/publisher/publish-accounts';
import type { PublishContentInput, PublishContentRejected, PublishContentResult } from '@/lib/upload/publish-content';
import type { LedgerClaimIntents } from '@/lib/upload/ledger-contract';
import type { PublishCall } from '@/lib/upload/remote-work';
import type { UploadHop } from '@/lib/upload/resumable/hop';

export interface CallDeadlineExpired {
  deadlineExpired: true;
}

export interface CallContext {
  slot: Pick<PublishSlot, 'id' | 'userId' | 'schedule' | 'outcomes'>;
  publish: PublishFn;
  persistOutcomes: PersistOutcomes;
  clock: () => Date;
  logId: string;
  scopeKey: string;
  ledgerIntents: LedgerClaimIntents;
  wait?: PublishWait;
}

function waitsFor(
  wait: PublishWait,
  started: AccountOutcome[],
  persist: PersistOutcomes,
  outcomes: AccountOutcome[],
): { call: PublishCall; hop: UploadHop; signal: AbortSignal } {
  const byAccount = new Map(started.map((outcome) => [outcome.accountId, outcome]));
  const states: Record<string, NonNullable<AccountOutcome['uploadState']>> = {};
  for (const outcome of started) if (outcome.uploadState !== undefined) states[outcome.accountId] = outcome.uploadState;
  return {
    call: {
      signal: wait.signal,
      resumeFor: (accountId) => byAccount.get(accountId)?.pendingRemote ?? null,
      remember: async (accountId, remote) => {
        const outcome = byAccount.get(accountId);
        if (outcome === undefined) return;
        outcome.pendingRemote = remote;
        await persist(outcomes, {});
      },
    },
    hop: { deadline: wait.deadline, states },
    signal: wait.signal,
  };
}

function timedOut(limitMs: number): PublishContentRejected {
  const error = `publish timed out after ${limitMs >= 60_000 ? Math.round(limitMs / 60_000) + ' minutes' : Math.round(limitMs / 1000) + ' seconds'}`;
  return { ok: false, status: 504, errorCode: 'transient', error, cause: new Error(error) };
}

function callLimit(input: PublishContentInput, now: Date): { limitMs: number; invocationDeadline: boolean } {
  const deadline = input.waits?.hop?.deadline;
  if (!(deadline instanceof Date)) return { limitMs: PUBLISH_CALL_TIMEOUT_MS, invocationDeadline: false };
  const grace = WAKEUP_CALL_DEADLINE_MS - WAKEUP_WORK_BUDGET_MS;
  return { limitMs: Math.max(1_000, deadline.getTime() + grace - now.getTime()), invocationDeadline: true };
}

export function deadlineExpired(result: PublishContentResult | CallDeadlineExpired): result is CallDeadlineExpired {
  return 'deadlineExpired' in result;
}

async function publishWithTimeout(
  publish: PublishFn,
  input: PublishContentInput,
  now: Date,
): Promise<PublishContentResult | CallDeadlineExpired> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const { limitMs, invocationDeadline } = callLimit(input, now);
  const deadline = new Promise<PublishContentResult | CallDeadlineExpired>((resolve) => {
    timer = setTimeout(() => resolve(invocationDeadline ? { deadlineExpired: true } : timedOut(limitMs)), limitMs);
  });
  try {
    return await Promise.race([publish(input), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export async function callProvider(
  context: CallContext,
  plan: ProviderPlan,
  form: FormData,
  started: AccountOutcome[],
): Promise<PublishContentResult | CallDeadlineExpired> {
  const { slot, publish, logId, clock, scopeKey, ledgerIntents } = context;
  const wait = context.wait;
  const waits = wait === undefined ? undefined : waitsFor(wait, started, context.persistOutcomes, slot.outcomes);
  const owner = slot.userId === null ? slot.schedule.userId : slot.userId;
  return publishWithTimeout(publish, {
    provider: plan.provider,
    userId: owner === null ? '' : owner,
    formData: form,
    scopeKeyRaw: scopeKey,
    logId,
    startTime: Date.now(),
    ...(waits === undefined ? {} : { waits }),
    ...(Object.keys(ledgerIntents).length === 0 ? {} : { ledgerIntents }),
  }, clock());
}
