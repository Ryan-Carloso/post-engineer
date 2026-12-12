import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import { logger } from '@/lib/logger';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { TOKEN_REFRESH_WINDOW_MS, type TokenRefreshProvider } from '@/lib/social-token-refresh';
import { refreshTokenIfNeeded } from '@/lib/social-token-refresh-deps';

export function expiresWithinRefreshWindow(tokenExpiresAt: string | null, now: number): boolean {
  if (tokenExpiresAt === null) return false;
  const expires = Date.parse(tokenExpiresAt);
  return Number.isFinite(expires) && expires > now && expires < now + TOKEN_REFRESH_WINDOW_MS;
}

async function refreshedInPlace(accountId: string, provider: TokenRefreshProvider): Promise<boolean> {
  try {
    return (await refreshTokenIfNeeded(accountId)) === 'refreshed';
  } catch (error) {
    logger.warn('[token-refresh] refresh before publishing failed; publishing with the current token', {
      provider,
      error: error instanceof Error ? error.message : 'unknown error',
    });
    return false;
  }
}

export async function getFreshSocialAccountTokens(
  supabase: SupabaseClient<Database>,
  ownerUserId: string,
  provider: TokenRefreshProvider,
  providerAccountId: string,
): ReturnType<typeof getSocialAccountTokens> {
  const current = await getSocialAccountTokens(supabase, ownerUserId, provider, providerAccountId);
  if (!expiresWithinRefreshWindow(current.account.tokenExpiresAt, Date.now())) return current;
  if (!(await refreshedInPlace(current.account.id, provider))) return current;
  return getSocialAccountTokens(supabase, ownerUserId, provider, providerAccountId);
}
