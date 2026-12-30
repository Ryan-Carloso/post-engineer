import type { NativeNetwork } from '@/lib/native/types';
import { runNativeEvents } from '@/lib/publisher/native-events';
import { indexOutcomes, outcomeKey } from '@/lib/publisher/outcomes';
import type { NativePublisherDeps } from '@/lib/publisher/native-deps';
import type { AccountOutcome, PublishSlot } from '@/lib/publisher/types';
import type { MastodonTextLimitsByAccount } from '@/lib/publisher/mastodon-limits';
import type { ResolvedThumbnail } from '@/lib/publisher/thumbnail';
import type { AccountPublishLimits } from '@/lib/publisher/account-limits';
import type { PublishContentInput, PublishContentResult } from '@/lib/upload/publish-content';
import { slotPublishScopeKey } from '@/lib/upload/ledger-contract';
import type { RenewLedger } from '@/lib/publisher/round-ledger';
import { maxAttemptsOf, providerOrder, runProviderRound, URL_INGEST_PROVIDERS, type ProviderRound } from '@/lib/publisher/provider-round';

export { URL_INGEST_PROVIDERS };

export type PublishFn = (input: PublishContentInput) => Promise<PublishContentResult>;

export type PersistOutcomes = (outcomes: AccountOutcome[], fields: Record<string, unknown>) => Promise<void>;

export interface StoredMediaRef {
  bucket: 'videos' | 'uploads';
  path: string;
}

export interface SlotMedia {
  name: string;
  bytes: Uint8Array<ArrayBuffer> | Blob | null;
  contentType: string;
  storageRef?: StoredMediaRef;
}

export interface ProviderFailure {
  provider: string;
  status: number | null;
  message: string;
  code: string;
  terminal: boolean;
  attempts: number;
  detail?: string;
}

export interface AccountPublishResult {
  outcomes: AccountOutcome[];
  expired: boolean;
  publishedProviders: string[];
  failedProviders: string[];
  nonUserFailedProviders: string[];
  firstError: string;
  maxAttempts: number;
  anyRetrying: boolean;
  anyPublished: boolean;
  budgetExhausted: boolean;
  newUserNotices: string[];
  providerFailures: ProviderFailure[];
  failureReason: string;
}

export interface PublishAccountsInput {
  slot: PublishSlot;
  media: SlotMedia;
  mediaItems?: SlotMedia[];
  thumbnail?: ResolvedThumbnail;
  title: string;
  description: string;
  publish: PublishFn;
  persistOutcomes: PersistOutcomes;
  clock: () => Date;
  logId: string;
  leaseSeconds: number;
  wait?: PublishWait;
  native?: NativePublisherDeps;
  syncAlarm?: () => Promise<unknown>;
  renewLedger?: RenewLedger;
  accountLimits?: Readonly<Record<string, AccountPublishLimits>>;
  track?: (event: string, properties: Record<string, unknown>) => void;
  mastodonLimits?: MastodonTextLimitsByAccount;
}

export interface NativeUploadTarget {
  network: NativeNetwork;
  publishAt: Date;
  slotAt: string | null;
}

export interface PublishWait {
  signal: AbortSignal;
  deadline: Date;
}

function summarize(
  result: AccountPublishResult,
  alreadyUser: Set<string>,
): void {
  const published: string[] = [];
  const failed: string[] = [];
  const nonUser: string[] = [];
  for (const outcome of result.outcomes) {
    const provider = outcome.provider;
    if (outcome.status === 'published') {
      result.anyPublished = true;
      if (!published.includes(provider)) published.push(provider);
    } else if (outcome.status === 'retrying') {
      result.anyRetrying = true;
      if (!failed.includes(provider)) failed.push(provider);
    } else if (outcome.status === 'failed') {
      if (!failed.includes(provider)) failed.push(provider);
      if (!outcome.requiresUser && !nonUser.includes(provider)) nonUser.push(provider);
    }
    const key = outcomeKey(provider, outcome.accountId, outcome.video);
    if (outcome.requiresUser && !alreadyUser.has(key) && outcome.notice !== null) {
      result.newUserNotices.push(outcome.notice);
    }
  }
  result.publishedProviders = published;
  result.failedProviders = failed;
  result.nonUserFailedProviders = nonUser;
  result.maxAttempts = maxAttemptsOf(result.outcomes);
  const names = failed.join(', ') || 'unknown';
  if (!result.anyPublished) result.failureReason = `all providers failed: ${names}`;
  else if (result.anyRetrying) result.failureReason = `some accounts still retrying: ${names}`;
}

async function nativeExpired(input: PublishAccountsInput, persistOutcomes: PersistOutcomes): Promise<boolean> {
  if (input.native === undefined) return false;
  const events = await runNativeEvents({
    slot: input.slot,
    deps: input.native,
    now: input.clock(),
    persist: (fields) => persistOutcomes(input.slot.outcomes, fields),
    ...(input.track === undefined ? {} : { track: input.track }),
  });
  return events === 'expired';
}

export async function publishSlotAccounts(input: PublishAccountsInput): Promise<AccountPublishResult> {
  const { slot, media, title, description, publish, persistOutcomes, clock, logId } = input;
  const thumbnail = input.thumbnail ?? { media: null, unavailable: false };
  const outcomes = slot.outcomes;
  const indexed = indexOutcomes(outcomes);
  const alreadyUser = new Set<string>();
  for (const [key, outcome] of indexed) if (outcome.requiresUser) alreadyUser.add(key);
  const result: AccountPublishResult = {
    outcomes,
    expired: false,
    publishedProviders: [],
    failedProviders: [],
    nonUserFailedProviders: [],
    firstError: '',
    maxAttempts: 0,
    anyRetrying: false,
    anyPublished: false,
    budgetExhausted: false,
    newUserNotices: [],
    providerFailures: [],
    failureReason: '',
  };
  const noteError = (message: string): void => {
    if (result.firstError === '') result.firstError = message;
  };

  const round: ProviderRound = {
    slot,
    media,
    mediaItems: input.mediaItems ?? [media],
    title,
    description,
    thumbnail,
    publish,
    persistOutcomes,
    clock,
    logId,
    scopeKey: slotPublishScopeKey(slot.id, media.name),
    leaseSeconds: input.leaseSeconds,
    indexed,
    legacySlot: outcomes.length === 0,
    published: new Set(
      outcomes.filter((item) => item.status === 'published').map((item) => `${item.provider}\u0000${item.accountId}`),
    ),
    result,
    noteError,
    ...(input.wait === undefined ? {} : { wait: input.wait }),
    ...(input.native === undefined ? {} : { native: input.native }),
    ...(input.syncAlarm === undefined ? {} : { syncAlarm: input.syncAlarm }),
    ...(input.renewLedger === undefined ? {} : { renewLedger: input.renewLedger }),
    ...(input.track === undefined ? {} : { track: input.track }),
    ...(input.mastodonLimits === undefined ? {} : { mastodonLimits: input.mastodonLimits }),
    ...(input.accountLimits === undefined ? {} : { accountLimits: input.accountLimits }),
  };

  if (await nativeExpired(input, persistOutcomes)) {
    result.expired = true;
    summarize(result, alreadyUser);
    return result;
  }

  for (const provider of providerOrder(slot.schedule.providers, input.wait !== undefined)) {
    await runProviderRound(round, provider);
    if (result.budgetExhausted) break;
  }

  summarize(result, alreadyUser);
  return result;
}
