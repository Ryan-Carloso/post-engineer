import { randomUUID } from 'node:crypto';
import type { SocialTokenPayload } from '@/lib/social-accounts';
import { TOKEN_REFRESH_PROVIDERS, type SocialProvider, type TokenRefreshProvider } from '@/lib/contracts/providers';
import { listAcrossUsers, pickFairBatch } from '@/lib/social-token-refresh-batch';

export { TOKEN_REFRESH_PROVIDERS, type TokenRefreshProvider };

export const TOKEN_REFRESH_WINDOW_MS = 10 * 24 * 60 * 60 * 1000;
export const TUMBLR_TOKEN_REFRESH_WINDOW_MS = 5 * 60 * 1000;
export const BLOGGER_TOKEN_REFRESH_WINDOW_MS = 5 * 60 * 1000;
const SHORT_TOKEN_REFRESH_WINDOW_MS = 5 * 60 * 1000;

const DEFAULT_REFRESH_WINDOW_BY_PROVIDER: Record<SocialProvider, number> = {
  youtube: SHORT_TOKEN_REFRESH_WINDOW_MS,
  instagram: TOKEN_REFRESH_WINDOW_MS,
  bluesky: TOKEN_REFRESH_WINDOW_MS,
  linkedin: TOKEN_REFRESH_WINDOW_MS,
  threads: TOKEN_REFRESH_WINDOW_MS,
  facebook: TOKEN_REFRESH_WINDOW_MS,
  pinterest: TOKEN_REFRESH_WINDOW_MS,
  '3speak': TOKEN_REFRESH_WINDOW_MS,
  fanvue: SHORT_TOKEN_REFRESH_WINDOW_MS,
  telegram: TOKEN_REFRESH_WINDOW_MS,
  tumblr: TUMBLR_TOKEN_REFRESH_WINDOW_MS,
  ghost: TOKEN_REFRESH_WINDOW_MS,
  wordpress: TOKEN_REFRESH_WINDOW_MS,
  blogger: BLOGGER_TOKEN_REFRESH_WINDOW_MS,
  mastodon: TOKEN_REFRESH_WINDOW_MS,
  devto: TOKEN_REFRESH_WINDOW_MS,
  hashnode: TOKEN_REFRESH_WINDOW_MS,
};

export function tokenRefreshWindowMs(provider: string | null | undefined): number {
  if (provider === null || provider === undefined) return TOKEN_REFRESH_WINDOW_MS;
  return (DEFAULT_REFRESH_WINDOW_BY_PROVIDER as Record<string, number>)[provider] ?? TOKEN_REFRESH_WINDOW_MS;
}

export function isArmedNeverExpires(
  provider: string,
  tokenExpiresAt: string | null | undefined,
  tokens: SocialTokenPayload,
): boolean {
  return (
    provider === 'facebook' &&
    tokenExpiresAt === null &&
    typeof tokens.refresh_token === 'string' &&
    tokens.refresh_token !== ''
  );
}

export const TOKEN_REFRESH_BATCH_LIMIT = 50;
const TOKEN_REFRESH_LEASE_MS = 60_000;
const TOKEN_REFRESH_LEASE_WAIT_ATTEMPTS = 16;
const TOKEN_REFRESH_LEASE_POLL_MS = 100;
const TOKEN_REFRESH_LEASE_MAX_POLL_MS = 2_000;

export const TOKEN_REFRESH_FAILED_EVENT = 'social_token_refresh_failed';

export interface TokenRefreshCandidate {
  id: string;
  userId: string;
  provider: TokenRefreshProvider;
  providerAccountId: string;
  tokens: SocialTokenPayload;
  tokenExpiresAt?: string | null;
  updatedAt: string;
}

interface RefreshedToken {
  accessToken: string;
  refreshToken?: string;
  refreshTokenExpiresAt?: number;
  expiresInSeconds: number | null;
}

export type SaveRefreshedResult = 'saved' | 'row_changed';

export interface TokenRefreshStore {
  listExpiring(
    providers: readonly TokenRefreshProvider[],
    after: Date | null,
    before: Date,
    limit: number,
    onlyId?: string,
    skipUserIds?: readonly string[],
  ): Promise<TokenRefreshCandidate[]>;
  saveRefreshed(
    candidate: TokenRefreshCandidate,
    tokens: SocialTokenPayload,
    expiresAt: Date | null,
  ): Promise<SaveRefreshedResult>;
  getCandidate?(accountId: string): Promise<TokenRefreshCandidate | null>;
  acquireLease?(accountId: string, ownerId: string, now: Date, leaseMs: number): Promise<boolean>;
  releaseLease?(accountId: string, ownerId: string): Promise<void>;
}

export type TokenRefresher = (tokens: SocialTokenPayload, candidate: TokenRefreshCandidate) => Promise<RefreshedToken>;

interface TokenRefreshLogger {
  info(message: string, metadata?: Record<string, unknown>): void;
  warn?(message: string, metadata?: Record<string, unknown>): void;
  error(message: string, cause: unknown, metadata?: Record<string, unknown>): void;
}

export interface TokenRefreshDeps {
  store: TokenRefreshStore;
  refreshers: Record<TokenRefreshProvider, TokenRefresher>;
  isUnauthorized: (error: unknown) => boolean;
  reportBroken: (candidate: TokenRefreshCandidate, error: unknown) => Promise<void>;
  rearm: (accountId: string, expiresAt: Date | null, provider: TokenRefreshProvider) => Promise<unknown>;
  track: (event: string, properties: Record<string, unknown>) => void;
  logger: TokenRefreshLogger;
  now: () => Date;
  wait?: (ms: number) => Promise<void>;
}

export interface TokenRefreshReport {
  refreshed: number;
  failed: number;
  unauthorized: number;
  skipped: number;
  truncated: boolean;
}

function validateRefreshed(provider: TokenRefreshProvider, refreshed: RefreshedToken): RefreshedToken {
  if (typeof refreshed.accessToken !== 'string' || refreshed.accessToken === '') {
    throw new Error(`${provider} token refresh returned no access token`);
  }
  if (refreshed.expiresInSeconds === null) {
    if (provider !== 'facebook') {
      throw new Error(`${provider} token refresh returned an invalid expires_in`);
    }
  } else if (!Number.isFinite(refreshed.expiresInSeconds) || refreshed.expiresInSeconds <= 0) {
    throw new Error(`${provider} token refresh returned an invalid expires_in`);
  }
  if (
    refreshed.refreshToken !== undefined &&
    (typeof refreshed.refreshToken !== 'string' || refreshed.refreshToken === '')
  ) {
    throw new Error(`${provider} token refresh returned an invalid refresh_token`);
  }
  if (
    refreshed.refreshTokenExpiresAt !== undefined &&
    (!Number.isFinite(refreshed.refreshTokenExpiresAt) || refreshed.refreshTokenExpiresAt <= 0)
  ) {
    throw new Error(`${provider} token refresh returned an invalid refresh_token_expiry_date`);
  }
  return refreshed;
}

export type TokenRefreshResult = 'refreshed' | 'row_changed' | 'skipped' | 'unauthorized' | 'failed';

function isCandidateDue(candidate: TokenRefreshCandidate, now: Date): boolean {
  if (typeof candidate.tokenExpiresAt !== 'string' || candidate.tokenExpiresAt === '') return true;
  const expires = Date.parse(candidate.tokenExpiresAt);
  if (!Number.isFinite(expires)) return true;
  const windowMs = tokenRefreshWindowMs(candidate.provider);
  return expires <= now.getTime() + windowMs;
}

function defaultWait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tokenPart(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

function tokenSnapshot(tokens: SocialTokenPayload): string {
  return `${tokenPart(tokens.access_token)}\u0000${tokenPart(tokens.refresh_token)}`;
}

function candidateChanged(before: TokenRefreshCandidate, current: TokenRefreshCandidate): boolean {
  return (
    before.updatedAt !== current.updatedAt ||
    before.tokenExpiresAt !== current.tokenExpiresAt ||
    tokenSnapshot(before.tokens) !== tokenSnapshot(current.tokens)
  );
}

interface RefreshOutcome {
  result: TokenRefreshResult;
  broken?: { candidate: TokenRefreshCandidate; error: unknown };
}

function outcome(result: TokenRefreshResult): RefreshOutcome {
  return { result };
}

async function refreshCandidateOnce(
  deps: TokenRefreshDeps,
  candidate: TokenRefreshCandidate,
): Promise<RefreshOutcome> {
  if (isArmedNeverExpires(candidate.provider, candidate.tokenExpiresAt, candidate.tokens)) {
    return outcome('skipped');
  }
  const accessToken = candidate.tokens.access_token;
  if (typeof accessToken !== 'string' || accessToken === '') {
    deps.logger.error('[token-refresh] stored token has no access_token', null, {
      provider: candidate.provider,
      account_id: candidate.providerAccountId,
    });
    return outcome('skipped');
  }
  try {
    const refreshed = validateRefreshed(
      candidate.provider,
      await deps.refreshers[candidate.provider](candidate.tokens, candidate),
    );
    const expiresAt =
      refreshed.expiresInSeconds === null
        ? null
        : new Date(deps.now().getTime() + refreshed.expiresInSeconds * 1000);
    const nextTokens: SocialTokenPayload = {
      ...candidate.tokens,
      access_token: refreshed.accessToken,
      ...(refreshed.refreshToken !== undefined ? { refresh_token: refreshed.refreshToken } : {}),
      ...(refreshed.refreshTokenExpiresAt !== undefined
        ? { refresh_token_expiry_date: refreshed.refreshTokenExpiresAt }
        : {}),
    };
    if (expiresAt === null) {
      delete nextTokens.expiry_date;
    } else {
      nextTokens.expiry_date = expiresAt.getTime();
    }
    const saved = await deps.store.saveRefreshed(candidate, nextTokens, expiresAt);
    if (saved === 'row_changed') {
      deps.logger.info('[token-refresh] account changed during refresh, kept the newer row', {
        provider: candidate.provider,
        account_id: candidate.providerAccountId,
      });
      return outcome('row_changed');
    }
    await deps.rearm(candidate.id, expiresAt, candidate.provider);
    return outcome('refreshed');
  } catch (error) {
    const unauthorized = deps.isUnauthorized(error);
    deps.logger.error('[token-refresh] refresh failed', error, {
      provider: candidate.provider,
      account_id: candidate.providerAccountId,
      unauthorized,
    });
    deps.track(TOKEN_REFRESH_FAILED_EVENT, {
      provider: candidate.provider,
      account_id: candidate.providerAccountId,
      user_id: candidate.userId,
      unauthorized,
    });
    if (!unauthorized) return outcome('failed');
    return { result: 'unauthorized', broken: { candidate, error } };
  }
}

function alreadyRefreshed(deps: TokenRefreshDeps, candidate: TokenRefreshCandidate): TokenRefreshResult {
  deps.logger.info('[token-refresh] another run already refreshed the account', {
    provider: candidate.provider,
    account_id: candidate.providerAccountId,
  });
  return 'skipped';
}

async function releaseLeaseQuietly(
  deps: TokenRefreshDeps,
  initial: TokenRefreshCandidate,
  ownerId: string,
): Promise<void> {
  try {
    await deps.store.releaseLease?.(initial.id, ownerId);
  } catch (releaseError) {
    deps.logger.error('[token-refresh] lease release failed', releaseError, {
      provider: initial.provider,
      account_id: initial.providerAccountId,
    });
  }
}

async function refreshHeldCandidate(
  deps: TokenRefreshDeps,
  initial: TokenRefreshCandidate,
  candidate: TokenRefreshCandidate,
  ownerId: string,
): Promise<RefreshOutcome> {
  try {
    const fresh = deps.store.getCandidate === undefined
      ? candidate
      : await deps.store.getCandidate(initial.id);
    if (fresh === null) return outcome('skipped');
    if (candidateChanged(initial, fresh) && !isCandidateDue(fresh, deps.now())) {
      return outcome(alreadyRefreshed(deps, fresh));
    }
    return await refreshCandidateOnce(deps, fresh);
  } finally {
    await releaseLeaseQuietly(deps, initial, ownerId);
  }
}

interface LeaseMiss {
  stop: TokenRefreshResult | null;
  candidate: TokenRefreshCandidate;
}

async function leaseMissOutcome(
  deps: TokenRefreshDeps,
  initial: TokenRefreshCandidate,
  candidate: TokenRefreshCandidate,
  wait: (ms: number) => Promise<void>,
  lastAttempt: boolean,
  attempt: number,
): Promise<LeaseMiss> {
  const refreshedByOther = deps.store.getCandidate === undefined
    ? null
    : await deps.store.getCandidate(initial.id);
  if (refreshedByOther === null && deps.store.getCandidate !== undefined) {
    return { stop: 'skipped', candidate };
  }
  if (refreshedByOther !== null && candidateChanged(initial, refreshedByOther) && !isCandidateDue(refreshedByOther, deps.now())) {
    return { stop: alreadyRefreshed(deps, refreshedByOther), candidate };
  }
  let nextCandidate = candidate;
  if (refreshedByOther !== null) nextCandidate = refreshedByOther;
  if (!lastAttempt) await wait(leasePollDelay(attempt));
  return { stop: null, candidate: nextCandidate };
}

async function resolveOutcome(deps: TokenRefreshDeps, pending: RefreshOutcome): Promise<TokenRefreshResult> {
  if (pending.broken !== undefined) {
    await deps.reportBroken(pending.broken.candidate, pending.broken.error);
  }
  return pending.result;
}

function leasePollDelay(attempt: number): number {
  return Math.min(TOKEN_REFRESH_LEASE_POLL_MS * 2 ** attempt, TOKEN_REFRESH_LEASE_MAX_POLL_MS);
}

async function refreshCandidate(
  deps: TokenRefreshDeps,
  initial: TokenRefreshCandidate,
): Promise<TokenRefreshResult> {
  if (deps.store.acquireLease === undefined) {
    return resolveOutcome(deps, await refreshCandidateOnce(deps, initial));
  }
  const ownerId = randomUUID();
  const wait = deps.wait ?? defaultWait;
  let candidate = initial;
  for (let attempt = 0; attempt < TOKEN_REFRESH_LEASE_WAIT_ATTEMPTS; attempt += 1) {
    const acquired = await deps.store.acquireLease(
      initial.id,
      ownerId,
      deps.now(),
      TOKEN_REFRESH_LEASE_MS,
    );
    if (acquired) {
      return resolveOutcome(deps, await refreshHeldCandidate(deps, initial, candidate, ownerId));
    }
    const miss = await leaseMissOutcome(
      deps,
      initial,
      candidate,
      wait,
      attempt + 1 >= TOKEN_REFRESH_LEASE_WAIT_ATTEMPTS,
      attempt,
    );
    if (miss.stop !== null) return miss.stop;
    candidate = miss.candidate;
  }
  deps.logger.info('[token-refresh] account is being refreshed by another run', {
    provider: initial.provider,
    account_id: initial.providerAccountId,
  });
  return 'skipped';
}

function tally(report: TokenRefreshReport, result: TokenRefreshResult): void {
  if (result === 'refreshed') report.refreshed += 1;
  if (result === 'skipped' || result === 'row_changed') report.skipped += 1;
  if (result === 'failed' || result === 'unauthorized') report.failed += 1;
  if (result === 'unauthorized') report.unauthorized += 1;
}

function sortCandidates(candidates: TokenRefreshCandidate[]): TokenRefreshCandidate[] {
  return candidates.sort((a, b) => {
    const left = a.tokenExpiresAt ? Date.parse(a.tokenExpiresAt) : 0;
    const right = b.tokenExpiresAt ? Date.parse(b.tokenExpiresAt) : 0;
    if (left !== right) return left - right;
    return a.id.localeCompare(b.id);
  });
}

export async function refreshExpiringSocialTokens(deps: TokenRefreshDeps): Promise<TokenRefreshReport> {
  const now = deps.now();
  const listed: TokenRefreshCandidate[] = [];
  for (const provider of TOKEN_REFRESH_PROVIDERS) {
    const before = new Date(now.getTime() + tokenRefreshWindowMs(provider));
    const limit = TOKEN_REFRESH_BATCH_LIMIT + 1;
    const rows = await listAcrossUsers(limit, (skipUserIds) => skipUserIds.length === 0
      ? deps.store.listExpiring([provider], null, before, limit)
      : deps.store.listExpiring([provider], null, before, limit, undefined, skipUserIds));
    listed.push(...rows);
  }
  sortCandidates(listed);
  const truncated = listed.length > TOKEN_REFRESH_BATCH_LIMIT;
  const candidates = pickFairBatch(listed, TOKEN_REFRESH_BATCH_LIMIT);
  const report: TokenRefreshReport = { refreshed: 0, failed: 0, unauthorized: 0, skipped: 0, truncated };

  for (const candidate of candidates) {
    tally(report, await refreshCandidate(deps, candidate));
  }

  if (truncated) {
    deps.logger.info('[token-refresh] batch limit reached, the rest waits for the next run', {
      limit: TOKEN_REFRESH_BATCH_LIMIT,
    });
  }
  return report;
}

const MAX_REFRESH_WINDOW_MS = Math.max(...Object.values(DEFAULT_REFRESH_WINDOW_BY_PROVIDER));

export async function refreshTokenIfNeededWith(
  deps: TokenRefreshDeps,
  accountId: string,
): Promise<TokenRefreshResult | 'not_due'> {
  const now = deps.now();
  const [candidate] = await deps.store.listExpiring(
    TOKEN_REFRESH_PROVIDERS,
    null,
    new Date(now.getTime() + MAX_REFRESH_WINDOW_MS),
    1,
    accountId,
  );
  if (candidate === undefined) return 'not_due';
  if (!isCandidateDue(candidate, now)) return 'not_due';
  return refreshCandidate(deps, candidate);
}

export async function refreshAccountTokenNowWith(
  deps: TokenRefreshDeps,
  accountId: string,
): Promise<TokenRefreshResult> {
  const candidate = deps.store.getCandidate === undefined
    ? null
    : await deps.store.getCandidate(accountId);
  if (candidate === null) return 'skipped';
  return refreshCandidate(deps, candidate);
}
