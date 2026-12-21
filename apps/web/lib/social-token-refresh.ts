import type { SocialTokenPayload } from '@/lib/social-accounts';
import {
  TOKEN_REFRESH_PROVIDERS,
  type AccountProvider,
  type TokenRefreshProvider,
} from '@/lib/contracts/providers';

export { TOKEN_REFRESH_PROVIDERS, type TokenRefreshProvider };

export const TOKEN_REFRESH_WINDOW_MS = 10 * 24 * 60 * 60 * 1000;
export const BLOGGER_TOKEN_REFRESH_WINDOW_MS = 5 * 60 * 1000;

const TOKEN_REFRESH_WINDOWS_MS: Record<TokenRefreshProvider, number> = {
  instagram: TOKEN_REFRESH_WINDOW_MS,
  threads: TOKEN_REFRESH_WINDOW_MS,
  blogger: BLOGGER_TOKEN_REFRESH_WINDOW_MS,
};

const DEFAULT_REFRESH_WINDOW_BY_PROVIDER: Record<AccountProvider, number> = {
  youtube: TOKEN_REFRESH_WINDOW_MS,
  instagram: TOKEN_REFRESH_WINDOW_MS,
  bluesky: TOKEN_REFRESH_WINDOW_MS,
  linkedin: TOKEN_REFRESH_WINDOW_MS,
  threads: TOKEN_REFRESH_WINDOW_MS,
  facebook: TOKEN_REFRESH_WINDOW_MS,
  pinterest: TOKEN_REFRESH_WINDOW_MS,
  '3speak': TOKEN_REFRESH_WINDOW_MS,
  rumble: TOKEN_REFRESH_WINDOW_MS,
  fanvue: TOKEN_REFRESH_WINDOW_MS,
  telegram: TOKEN_REFRESH_WINDOW_MS,
  wordpress: TOKEN_REFRESH_WINDOW_MS,
  blogger: BLOGGER_TOKEN_REFRESH_WINDOW_MS,
  ghost: TOKEN_REFRESH_WINDOW_MS,
  kick: TOKEN_REFRESH_WINDOW_MS,
  mastodon: TOKEN_REFRESH_WINDOW_MS,
};

export function tokenRefreshWindowMs(provider: string | null | undefined): number {
  if (provider === null || provider === undefined) return TOKEN_REFRESH_WINDOW_MS;
  return (DEFAULT_REFRESH_WINDOW_BY_PROVIDER as Record<string, number>)[provider] ?? TOKEN_REFRESH_WINDOW_MS;
}

export const TOKEN_REFRESH_BATCH_LIMIT = 50;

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
  expiresInSeconds: number;
}

export type SaveRefreshedResult = 'saved' | 'row_changed';

export interface TokenRefreshStore {
  listExpiring(
    providers: readonly TokenRefreshProvider[],
    after: Date | null,
    before: Date,
    limit: number,
    onlyId?: string,
  ): Promise<TokenRefreshCandidate[]>;
  saveRefreshed(
    candidate: TokenRefreshCandidate,
    tokens: SocialTokenPayload,
    expiresAt: Date,
  ): Promise<SaveRefreshedResult>;
  getCandidate?(accountId: string): Promise<TokenRefreshCandidate | null>;
}

type TokenRefresher = (tokens: SocialTokenPayload) => Promise<RefreshedToken>;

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
  rearm: (accountId: string, expiresAt: Date, provider: TokenRefreshProvider) => Promise<unknown>;
  track: (event: string, properties: Record<string, unknown>) => void;
  logger: TokenRefreshLogger;
  now: () => Date;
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
  if (!Number.isFinite(refreshed.expiresInSeconds) || refreshed.expiresInSeconds <= 0) {
    throw new Error(`${provider} token refresh returned an invalid expires_in`);
  }
  if (
    refreshed.refreshToken !== undefined &&
    (typeof refreshed.refreshToken !== 'string' || refreshed.refreshToken === '')
  ) {
    throw new Error(`${provider} token refresh returned an invalid refresh_token`);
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

async function refreshCandidate(deps: TokenRefreshDeps, candidate: TokenRefreshCandidate): Promise<TokenRefreshResult> {
  const accessToken = candidate.tokens.access_token;
  if (typeof accessToken !== 'string' || accessToken === '') {
    deps.logger.error('[token-refresh] stored token has no access_token', null, {
      provider: candidate.provider,
      accountId: candidate.providerAccountId,
    });
    return 'skipped';
  }
  try {
    const refreshed = validateRefreshed(
      candidate.provider,
      await deps.refreshers[candidate.provider](candidate.tokens),
    );
    const expiresAt = new Date(deps.now().getTime() + refreshed.expiresInSeconds * 1000);
    const nextTokens: SocialTokenPayload = {
      ...candidate.tokens,
      access_token: refreshed.accessToken,
      expiry_date: expiresAt.getTime(),
      ...(refreshed.refreshToken !== undefined ? { refresh_token: refreshed.refreshToken } : {}),
    };
    const saved = await deps.store.saveRefreshed(candidate, nextTokens, expiresAt);
    if (saved === 'row_changed') {
      deps.logger.info('[token-refresh] account changed during refresh, kept the newer row', {
        provider: candidate.provider,
        accountId: candidate.providerAccountId,
      });
      return 'row_changed';
    }
    await deps.rearm(candidate.id, expiresAt, candidate.provider);
    return 'refreshed';
  } catch (error) {
    const unauthorized = deps.isUnauthorized(error);
    deps.logger.error('[token-refresh] refresh failed', error, {
      provider: candidate.provider,
      accountId: candidate.providerAccountId,
      unauthorized,
    });
    deps.track(TOKEN_REFRESH_FAILED_EVENT, {
      provider: candidate.provider,
      account_id: candidate.providerAccountId,
      user_id: candidate.userId,
      unauthorized,
    });
    if (!unauthorized) return 'failed';
    await deps.reportBroken(candidate, error);
    return 'unauthorized';
  }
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
    const rows = await deps.store.listExpiring(
      [provider],
      null,
      before,
      TOKEN_REFRESH_BATCH_LIMIT + 1,
    );
    listed.push(...rows);
  }
  sortCandidates(listed);
  const truncated = listed.length > TOKEN_REFRESH_BATCH_LIMIT;
  const candidates = listed.slice(0, TOKEN_REFRESH_BATCH_LIMIT);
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

const MAX_REFRESH_WINDOW_MS = Math.max(...Object.values(TOKEN_REFRESH_WINDOWS_MS));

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
  const candidate = await deps.store.getCandidate?.(accountId) ?? null;
  if (candidate === null) return 'skipped';
  return refreshCandidate(deps, candidate);
}
