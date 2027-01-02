import { PROVIDER_LABELS } from '@/lib/account-options';
import { isSocialProvider } from '@/lib/contracts/providers';
import { nativeConfirmAt, nativeEventTimes, type NativeState } from '@/lib/native/types';
import { MAX_DISPATCH_HOPS, MAX_PUBLISH_ATTEMPTS, PUBLISH_IN_PROGRESS_DELAYS_SECONDS } from '@/lib/publisher/constants';
import { nextRemoteCheckAt, PUBLISH_PROCESSING_CODE, type PendingRemote } from '@/lib/upload/remote-work';
import type { ResumableUploadState } from '@/lib/upload/resumable/hop';
import { providerFailureNotice, rcQuotaNotice, uploadLimitNotice } from '@/lib/publish-user-notice';
import { decidePublishRetry, failureDisposition, nextDelaySeconds } from '@/lib/publisher/retry-policy';
import { scrubErrorText } from '@/lib/publisher/scrub-error';
import { attemptsOf, type AccountOutcome } from '@/lib/publisher/types';

export { nextDelaySeconds };

const USER_CODES: readonly string[] = [
  'email_not_verified',
  'token_expired',
  'token_missing',
  'disconnected',
  'account_suspended',
  'insufficient_scopes',
  'provider_plan_required',
  'publication_permission_denied',
  'publication_not_found',
  'invalid_site_url',
];
export const UPLOAD_PENDING_CODE = 'upload_pending';
const UPLOAD_RESUME_DELAY_SECONDS = 5;
const NATIVE_SCHEDULED_STATUS = 'scheduled';
const LINK_FIELDS = ['videoUrl', 'permalink', 'postId'] as const;

export type OutcomeKey = `${string}\u0000${string}\u0000${string}`;

export function outcomeKey(provider: string, accountId: string, video: string): OutcomeKey {
  return `${provider}\u0000${accountId}\u0000${video}`;
}

export function providerFailureState(outcomes: readonly AccountOutcome[]): { terminal: boolean; attempts: number } {
  const terminal = outcomes.length > 0 && outcomes.every((outcome) => outcome.status === 'failed');
  const attempts = outcomes.reduce((max, outcome) => Math.max(max, attemptsOf(outcome)), 0);
  return { terminal, attempts };
}

export function leaseIso(now: Date, leaseSeconds: number): string {
  return new Date(now.getTime() + leaseSeconds * 1000).toISOString();
}

function providerLabel(provider: string): string {
  return isSocialProvider(provider) ? PROVIDER_LABELS[provider] : provider;
}

export function userNotice(provider: string, code: string): string | null {
  const label = providerLabel(provider);
  if (code === 'email_not_verified') {
    return (
      `${label} did not publish because the email on this account is not verified. ` +
      `This is a problem with your account. Only you can fix it: verify the email on ${label}.`
    );
  }
  if (code === 'provider_plan_required') {
    return (
      `${label} did not publish because the publication does not have an active Hashnode Pro plan. ` +
      `This is a problem with your account. Only you can fix it: activate Hashnode Pro on the publication, then schedule the post again.`
    );
  }
  if (code === 'publication_permission_denied') {
    return (
      `${label} did not publish because this account does not have permission to publish in the publication. ` +
      `Ask the publication owner for publish access or connect a publication where you can publish.`
    );
  }
  if (code === 'publication_not_found') {
    return (
      `${label} did not publish because the publication could not be found. ` +
      `Reconnect the Hashnode account and choose an existing Pro publication.`
    );
  }
  if (code === 'account_suspended') {
    return (
      `${label} did not publish because the account is suspended. ` +
      `This is a problem with your account. Only you can fix it: check the account status with ${label}.`
    );
  }
  if (code === 'insufficient_scopes') {
    return (
      `${label} did not publish because the account is missing permissions. ` +
      `This is a problem with your account. Only you can fix it: reconnect ${label} and accept every permission requested.`
    );
  }
  if (code === 'invalid_site_url') {
    return (
      `${label} did not publish because its saved site URL or API path does not point to the provider's API. ` +
      `This is a problem with your account. Only you can fix it: reconnect ${label} with the correct Admin API URL.`
    );
  }
  if (USER_CODES.includes(code)) {
    return (
      `${label} did not publish because the account needs to be reconnected. ` +
      `This is a problem with your account. Only you can fix it: reconnect ${label}.`
    );
  }
  if (code === 'publish_unknown') {
    return (
      `${label} may already have published this video, but the publish record was lost. ` +
      `Check ${label} before posting it again: this slot will not retry on its own.`
    );
  }
  return null;
}

function actionSentence(provider: string, code: string, exhausted = false): string {
  const notice = userNotice(provider, code);
  if (notice !== null) return notice;
  if (code === 'upload_limit') return uploadLimitNotice(provider, exhausted);
  if (code === 'rc_quota') return rcQuotaNotice(provider, exhausted);
  return providerFailureNotice(provider, code);
}

export function classifyFailure(errorCode: string | null): { code: string; requiresUser: boolean } {
  const disposition = failureDisposition(errorCode);
  return { code: disposition.code, requiresUser: disposition.requiresUser };
}

export function indexOutcomes(outcomes: AccountOutcome[]): Map<OutcomeKey, AccountOutcome> {
  const found = new Map<OutcomeKey, AccountOutcome>();
  for (const outcome of outcomes) found.set(outcomeKey(outcome.provider, outcome.accountId, outcome.video), outcome);
  return found;
}

export function isTerminal(outcome: AccountOutcome | undefined): boolean {
  if (outcome === undefined) return false;
  if (outcome.status === 'published') return true;
  if (outcome.status !== 'failed') return false;
  if (outcome.requiresUser) return true;
  if (outcome.code !== 'transient') return true;
  return attemptsOf(outcome) >= MAX_PUBLISH_ATTEMPTS;
}

export function hasLiveOutcome(outcomes: AccountOutcome[]): boolean {
  return outcomes.some((outcome) => outcome.status === 'published' || outcome.status === 'retrying');
}

export function priorAttempts(
  outcome: AccountOutcome | undefined,
  slotAttempts: number,
  legacySlot: boolean,
): number {
  if (outcome !== undefined) return outcome.attempts === null ? slotAttempts : outcome.attempts;
  return legacySlot ? slotAttempts : 0;
}

export function isDue(outcome: AccountOutcome | undefined, now: Date): boolean {
  if (outcome === undefined) return true;
  if (outcome.status !== 'retrying') return !isTerminal(outcome);
  if (attemptsOf(outcome) >= MAX_PUBLISH_ATTEMPTS) return true;
  if (outcome.retryAt === null || outcome.retryAt === '') return true;
  const wake = Date.parse(outcome.retryAt);
  if (Number.isNaN(wake)) return true;
  return wake <= now.getTime();
}

export function exhaustOutcome(outcome: AccountOutcome): void {
  const code = outcome.code === 'upload_limit' || outcome.code === 'rc_quota' ? outcome.code : 'retries_exhausted';
  outcome.status = 'failed';
  outcome.code = code;
  outcome.requiresUser = true;
  outcome.notice = actionSentence(outcome.provider, code, code === 'upload_limit' || code === 'rc_quota');
  outcome.retryAt = null;
  delete outcome.nextEventAt;
  delete outcome.pendingRemote;
  delete outcome.retryAfterSeconds;
  delete outcome.rcQuotaFirstFailedAt;
}

export interface InProgressWait {
  delaySeconds: number;
  exhausted: boolean;
}

export function inProgressWait(waitedSeconds: number): InProgressWait {
  let spent = 0;
  for (const delaySeconds of PUBLISH_IN_PROGRESS_DELAYS_SECONDS) {
    if (waitedSeconds < spent + delaySeconds) return { delaySeconds, exhausted: false };
    spent += delaySeconds;
  }
  return { delaySeconds: 0, exhausted: true };
}

export function stampRetryEvent(outcome: AccountOutcome, retryAt: string): void {
  if (outcome.native !== undefined) return;
  outcome.nextEventAt = retryAt;
}

function waitWithoutAttempt(outcome: AccountOutcome, code: string, retryAt: Date): void {
  outcome.status = 'retrying';
  outcome.code = code;
  outcome.requiresUser = false;
  outcome.notice = null;
  outcome.error = null;
  outcome.attempts = Math.max(attemptsOf(outcome) - 1, 0);
  outcome.retryAt = retryAt.toISOString();
  stampRetryEvent(outcome, retryAt.toISOString());
  delete outcome.detail;
  delete outcome.retryAfterSeconds;
}

export function processingOutcome(outcome: AccountOutcome, remote: PendingRemote, now: Date): void {
  waitWithoutAttempt(outcome, PUBLISH_PROCESSING_CODE, nextRemoteCheckAt(remote, now));
  outcome.pendingRemote = remote;
}

export function uploadPendingOutcome(outcome: AccountOutcome, state: ResumableUploadState, now: Date): void {
  waitWithoutAttempt(outcome, UPLOAD_PENDING_CODE, new Date(now.getTime() + UPLOAD_RESUME_DELAY_SECONDS * 1000));
  outcome.uploadState = state;
}

export const DISPATCH_HOPS_EXHAUSTED_MESSAGE =
  `publish did not finish after ${MAX_DISPATCH_HOPS} dispatch hops, so the accounts still pending were not published`;

export function continueOutcome(outcome: AccountOutcome, now: Date): void {
  waitWithoutAttempt(outcome, 'transient', now);
}

function pendingOutcome(outcome: AccountOutcome): boolean {
  if (isTerminal(outcome)) return false;
  return outcome.native?.status !== NATIVE_SCHEDULED_STATUS;
}

export function failPendingOutcomes(outcomes: AccountOutcome[], message: string): void {
  for (const outcome of outcomes) {
    if (!pendingOutcome(outcome)) continue;
    const code = outcome.code === 'upload_limit' || outcome.code === 'rc_quota' ? outcome.code : 'retries_exhausted';
    outcome.status = 'failed';
    outcome.code = code;
    outcome.requiresUser = true;
    outcome.notice = actionSentence(outcome.provider, code, code === 'upload_limit' || code === 'rc_quota');
    outcome.error = scrubErrorText(message, 200);
    outcome.retryAt = null;
    delete outcome.nextEventAt;
    delete outcome.pendingRemote;
    delete outcome.uploadState;
    delete outcome.retryAfterSeconds;
    delete outcome.rcQuotaFirstFailedAt;
  }
}

export function rcQuotaJitterSeconds(accountId: string, video: string): number {
  const key = `${accountId}\u0000${video}`;
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % (2 * 60 * 60 + 1);
}

function stampRcQuotaFailure(outcome: AccountOutcome, code: string, now: Date): void {
  if (code !== 'rc_quota') {
    delete outcome.rcQuotaFirstFailedAt;
    return;
  }
  outcome.attempts = Math.max(attemptsOf(outcome) - 1, 0);
  if (outcome.rcQuotaFirstFailedAt === undefined || Number.isNaN(Date.parse(outcome.rcQuotaFirstFailedAt))) {
    outcome.rcQuotaFirstFailedAt = now.toISOString();
  }
}

export function failOutcome(
  outcome: AccountOutcome,
  message: string,
  errorCode: string | null,
  now: Date,
  detail?: string | null,
  retryAfterSeconds?: number | null,
  remoteTerminal?: boolean,
): void {
  delete outcome.uploadState;
  if (remoteTerminal === true) delete outcome.pendingRemote;
  if (typeof detail === 'string' && detail.trim() !== '') {
    outcome.detail = scrubErrorText(detail, 300);
  } else {
    delete outcome.detail;
  }
  if (typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
    outcome.retryAfterSeconds = Math.ceil(retryAfterSeconds);
  } else {
    delete outcome.retryAfterSeconds;
  }
  outcome.error = scrubErrorText(message, 200);
  if (errorCode === 'publish_in_progress') {
    const wait = inProgressWait(outcome.inProgressWaitSeconds ?? 0);
    if (wait.exhausted) {
      delete outcome.pendingRemote;
      delete outcome.retryAfterSeconds;
      outcome.requiresUser = true;
      outcome.status = 'failed';
      outcome.code = 'publish_unknown';
      outcome.notice = actionSentence(outcome.provider, 'publish_unknown');
      outcome.retryAt = null;
      delete outcome.nextEventAt;
      return;
    }
    outcome.inProgressWaitSeconds = (outcome.inProgressWaitSeconds ?? 0) + wait.delaySeconds;
    outcome.requiresUser = false;
    outcome.status = 'retrying';
    outcome.code = 'publish_in_progress';
    outcome.notice = null;
    outcome.attempts = Math.max(attemptsOf(outcome) - 1, 0);
    const retryAt = new Date(now.getTime() + wait.delaySeconds * 1000).toISOString();
    outcome.retryAt = retryAt;
    stampRetryEvent(outcome, retryAt);
    return;
  }
  const decision = decidePublishRetry(errorCode, attemptsOf(outcome), outcome.retryAfterSeconds, {
    now,
    rcQuotaFirstFailedAt: outcome.rcQuotaFirstFailedAt ?? null,
  });
  outcome.requiresUser = decision.requiresUser;
  if (decision.action === 'fail') {
    if (decision.code !== 'publish_unknown') delete outcome.pendingRemote;
    delete outcome.retryAfterSeconds;
    delete outcome.rcQuotaFirstFailedAt;
    outcome.status = 'failed';
    outcome.code = decision.code;
    outcome.notice = actionSentence(outcome.provider, decision.code, decision.exhausted);
    outcome.retryAt = null;
    delete outcome.nextEventAt;
    return;
  }
  outcome.status = 'retrying';
  outcome.code = decision.code;
  outcome.requiresUser = false;
  outcome.notice = null;
  stampRcQuotaFailure(outcome, decision.code, now);
  const jitterSeconds = decision.code === 'rc_quota' ? rcQuotaJitterSeconds(outcome.accountId, outcome.video) : 0;
  const retryAt = new Date(now.getTime() + (decision.delaySeconds + jitterSeconds) * 1000).toISOString();
  outcome.retryAt = retryAt;
  stampRetryEvent(outcome, retryAt);
}

export function publishOutcome(outcome: AccountOutcome, source: Record<string, unknown>): void {
  delete outcome.pendingRemote;
  delete outcome.uploadState;
  outcome.status = 'published';
  delete outcome.rcQuotaFirstFailedAt;
  delete outcome.retryAfterSeconds;
  outcome.code = null;
  outcome.requiresUser = false;
  outcome.notice = null;
  outcome.error = null;
  delete outcome.detail;
  delete outcome.retryAfterSeconds;
  outcome.retryAt = null;
  delete outcome.nextEventAt;
  delete outcome.detail;
  delete outcome.retryAfterSeconds;
  for (const name of LINK_FIELDS) {
    const value = source[name];
    if (typeof value === 'string' && value !== '') outcome[name] = value;
  }
  const raw = source.warnings;
  const warnings = Array.isArray(raw)
    ? raw.filter((item): item is string => typeof item === 'string' && item !== '')
    : [];
  if (warnings.length > 0) outcome.warnings = warnings;
  else delete outcome.warnings;
}

export function blankOutcome(provider: string, accountId: string, video: string, attempts: number): AccountOutcome {
  return {
    provider,
    accountId,
    video,
    status: 'retrying',
    attempts,
    code: 'transient',
    requiresUser: false,
    notice: null,
    error: null,
    retryAt: null,
  };
}

export function upsertOutcome(outcomes: AccountOutcome[], outcome: AccountOutcome): void {
  const index = outcomes.findIndex(
    (existing) =>
      existing.provider === outcome.provider &&
      existing.accountId === outcome.accountId &&
      existing.video === outcome.video,
  );
  if (index === -1) outcomes.push(outcome);
  else outcomes[index] = outcome;
}

export interface NextEventOptions {
  publishNotBefore?: string | null;
  nativeUpload?: boolean;
}

function timeOf(value: string | null): number | null {
  if (value === null || value === '') return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function publishTimeOf(slotAt: string | null, publishNotBefore: string | null): number | null {
  const at = timeOf(slotAt);
  const floor = timeOf(publishNotBefore);
  if (at === null) return floor;
  if (floor === null) return at;
  return Math.max(at, floor);
}

function nativeNextEvent(native: NativeState, now: Date): Date | null {
  if (native.status !== 'scheduled') return null;
  const times = nativeEventTimes(native.publishAt, now);
  if (times === null) return null;
  if (times.accessCheckAt.getTime() > now.getTime()) return times.accessCheckAt;
  const confirmAt = nativeConfirmAt(native.publishAt, native.checks ?? 0);
  if (confirmAt === null) return null;
  return confirmAt.getTime() > now.getTime() ? confirmAt : new Date(now.getTime());
}

function alarmNextEvent(
  outcome: AccountOutcome,
  slotAt: string | null,
  publishNotBefore: string | null,
  now: Date,
): Date | null {
  const candidates: number[] = [];
  const publishAt = publishTimeOf(slotAt, publishNotBefore);
  if (publishAt !== null) candidates.push(publishAt);
  const retryAt = timeOf(outcome.retryAt);
  if (retryAt !== null) candidates.push(retryAt);
  if (outcome.pendingRemote !== undefined) {
    candidates.push(nextRemoteCheckAt(outcome.pendingRemote, now).getTime());
  }
  if (outcome.uploadState !== undefined) {
    candidates.push(now.getTime() + UPLOAD_RESUME_DELAY_SECONDS * 1000);
  }
  if (candidates.length === 0) return null;
  return new Date(Math.min(...candidates));
}

export function nextEventAtOf(
  outcome: AccountOutcome,
  slotAt: string | null,
  now: Date,
  options: NextEventOptions = {},
): Date | null {
  if (isTerminal(outcome)) return null;
  if (outcome.native !== undefined) return nativeNextEvent(outcome.native, now);
  if (options.nativeUpload === true) return new Date(now.getTime());
  return alarmNextEvent(outcome, slotAt, options.publishNotBefore ?? null, now);
}
