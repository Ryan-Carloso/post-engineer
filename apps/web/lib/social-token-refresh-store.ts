import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import { decryptTokens, encryptTokens, type AccountTokenEncryptionContext } from '@/lib/token-crypto';
import { logger } from '@/lib/logger';
import { TOKEN_REFRESH_PROVIDERS } from '@/lib/contracts/providers';
import {
  isArmedNeverExpires,
  type SaveRefreshedResult,
  type TokenRefreshCandidate,
  type TokenRefreshProvider,
  type TokenRefreshStore,
} from '@/lib/social-token-refresh';

const CANDIDATE_COLUMNS = 'id, user_id, provider, provider_account_id, encrypted_tokens, token_expires_at, updated_at';

function isRefreshProvider(
  value: string,
  providers: readonly TokenRefreshProvider[],
): value is TokenRefreshProvider {
  return providers.some((provider) => provider === value);
}

type CandidateRow = {
  id: string;
  user_id: string;
  provider: string;
  provider_account_id: string;
  encrypted_tokens: string;
  token_expires_at: string | null;
  updated_at: string;
};

function accountTokenContext(row: CandidateRow): AccountTokenEncryptionContext {
  return {
    purpose: 'social-account-tokens',
    userId: row.user_id,
    provider: row.provider,
    accountId: row.provider_account_id,
  };
}

function toCandidate(row: CandidateRow): TokenRefreshCandidate | null {
  try {
    return {
      id: row.id,
      userId: row.user_id,
      provider: row.provider as TokenRefreshProvider,
      providerAccountId: row.provider_account_id,
      tokens: decryptTokens(row.encrypted_tokens, accountTokenContext(row)),
      tokenExpiresAt: row.token_expires_at,
      updatedAt: row.updated_at,
    };
  } catch (decryptError) {
    logger.error('[token-refresh] stored token could not be decrypted', decryptError, {
      provider: row.provider,
      account_id: row.provider_account_id,
    });
    return null;
  }
}

function candidatesFromRows(
  rows: CandidateRow[],
  providers: readonly TokenRefreshProvider[],
): TokenRefreshCandidate[] {
  const candidates: TokenRefreshCandidate[] = [];
  for (const row of rows) {
    if (!isRefreshProvider(row.provider, providers)) continue;
    const candidate = toCandidate(row);
    if (candidate !== null) candidates.push(candidate);
  }
  return candidates;
}

function readNullExpiryPage(
  supabase: SupabaseClient<Database>,
  providers: readonly TokenRefreshProvider[],
  range: { from: number; to: number },
  onlyId: string | undefined,
  skipUserIds: readonly string[],
) {
  const nullBase = supabase
    .from('social_accounts')
    .select(CANDIDATE_COLUMNS)
    .in('provider', [...providers])
    .is('token_expires_at', null);
  const matching = onlyId === undefined ? nullBase.eq('needs_reconnect', false) : nullBase.eq('id', onlyId);
  const shared = skipUserIds.length === 0
    ? matching
    : matching.not('user_id', 'in', `(${skipUserIds.join(',')})`);
  return shared.order('id', { ascending: true }).range(range.from, range.to);
}

async function listNullExpiryCandidates(
  supabase: SupabaseClient<Database>,
  providers: readonly TokenRefreshProvider[],
  limit: number,
  onlyId: string | undefined,
  skipUserIds: readonly string[],
): Promise<TokenRefreshCandidate[]> {
  const nullCandidates: TokenRefreshCandidate[] = [];
  let offset = 0;
  while (nullCandidates.length < limit) {
    const page = await readNullExpiryPage(supabase, providers, { from: offset, to: offset + limit - 1 }, onlyId, skipUserIds);
    if (page.error) {
      throw new Error(`Failed to list expiring social tokens: ${page.error.message}`);
    }
    const rows = page.data === null ? [] : page.data;
    for (const candidate of candidatesFromRows(rows, providers)) {
      if (isArmedNeverExpires(candidate.provider, candidate.tokenExpiresAt, candidate.tokens)) continue;
      nullCandidates.push(candidate);
    }
    if (rows.length < limit) break;
    offset += limit;
  }
  return nullCandidates;
}

export function createTokenRefreshStore(supabase: SupabaseClient<Database>): TokenRefreshStore {
  return {
    async listExpiring(providers, after, before, limit, onlyId, skipUserIds = []) {
      const expiringBase = supabase
        .from('social_accounts')
        .select(CANDIDATE_COLUMNS)
        .in('provider', [...providers])
        .lt('token_expires_at', before.toISOString());
      const expiring = after === null ? expiringBase : expiringBase.gt('token_expires_at', after.toISOString());
      const matching = onlyId === undefined ? expiring.eq('needs_reconnect', false) : expiring.eq('id', onlyId);
      const shared = skipUserIds.length === 0
        ? matching
        : matching.not('user_id', 'in', `(${skipUserIds.join(',')})`);
      const { data, error } = await shared
        .order('token_expires_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(limit);
      if (error) {
        throw new Error(`Failed to list expiring social tokens: ${error.message}`);
      }
      const expiringCandidates = candidatesFromRows(data ?? [], providers);
      if (after !== null) return expiringCandidates;
      const nullCandidates = await listNullExpiryCandidates(supabase, providers, limit, onlyId, skipUserIds);
      return [...nullCandidates, ...expiringCandidates].slice(0, limit);
    },

    async getCandidate(accountId): Promise<TokenRefreshCandidate | null> {
      const { data, error } = await supabase
        .from('social_accounts')
        .select(CANDIDATE_COLUMNS)
        .eq('id', accountId)
        .maybeSingle();
      if (error) {
        throw new Error(`Failed to read social account token: ${error.message}`);
      }
      if (data === null || data === undefined) return null;
      if (!isRefreshProvider(data.provider, TOKEN_REFRESH_PROVIDERS)) return null;
      return toCandidate(data);
    },

    async acquireLease(accountId, ownerId, now, leaseMs): Promise<boolean> {
      const { data, error } = await supabase.rpc('acquire_social_token_refresh_lease', {
        p_account_id: accountId,
        p_lease_id: ownerId,
        p_now: now.toISOString(),
        p_lease: `${Math.round(leaseMs / 1000)} seconds`,
      });
      if (error) {
        throw new Error(`Failed to acquire token refresh lease: ${error.message}`);
      }
      return data === true;
    },

    async releaseLease(accountId, ownerId): Promise<void> {
      const { error } = await supabase.rpc('release_social_token_refresh_lease', {
        p_account_id: accountId,
        p_lease_id: ownerId,
      });
      if (error) {
        throw new Error(`Failed to release token refresh lease: ${error.message}`);
      }
    },

    async saveRefreshed(candidate, tokens, expiresAt): Promise<SaveRefreshedResult> {
      const { data, error } = await supabase
        .from('social_accounts')
        .update({
          encrypted_tokens: encryptTokens(tokens, {
            purpose: 'social-account-tokens',
            userId: candidate.userId,
            provider: candidate.provider,
            accountId: candidate.providerAccountId,
          }),
          token_expires_at: expiresAt === null ? null : expiresAt.toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', candidate.id)
        .eq('user_id', candidate.userId)
        .eq('updated_at', candidate.updatedAt)
        .select('id');
      if (error) {
        throw new Error(`Failed to save refreshed social token: ${error.message}`);
      }
      return (data ?? []).length === 0 ? 'row_changed' : 'saved';
    },
  };
}
