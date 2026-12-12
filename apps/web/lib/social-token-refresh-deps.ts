import 'server-only';

import { isUnauthorizedError } from '@/lib/account-break';
import { trackApiEvent } from '@/lib/analytics';
import { syncTokenAlarm } from '@/lib/dispatch/token-alarm';
import { InstagramService } from '@/lib/instagram';
import { logger } from '@/lib/logger';
import { notifyAccountBreak } from '@/lib/owner-alert-mail';
import { refreshTokenIfNeededWith, type TokenRefreshDeps, type TokenRefreshResult } from '@/lib/social-token-refresh';
import { createTokenRefreshStore } from '@/lib/social-token-refresh-store';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { refreshThreadsToken } from '@/lib/threads';

export function createTokenRefreshDeps(now: () => Date = () => new Date()): TokenRefreshDeps {
  return {
    store: createTokenRefreshStore(createSupabaseServiceClient()),
    refreshers: {
      instagram: async (accessToken) => {
        const token = await new InstagramService().refreshLongLivedToken(accessToken);
        return { accessToken: token.accessToken, expiresInSeconds: token.expiresIn };
      },
      threads: async (accessToken) => {
        const token = await refreshThreadsToken(accessToken);
        return { accessToken: token.access_token, expiresInSeconds: token.expires_in };
      },
    },
    isUnauthorized: isUnauthorizedError,
    reportBroken: async (candidate, error) => {
      try {
        await notifyAccountBreak({
          userId: candidate.userId,
          provider: candidate.provider,
          accountId: candidate.providerAccountId,
          socialAccountId: candidate.id,
          error,
        });
      } catch (notifyError) {
        logger.error('[token-refresh] owner alert failed', notifyError);
      }
    },
    rearm: (accountId, expiresAt) => syncTokenAlarm(accountId, expiresAt),
    track: trackApiEvent,
    logger,
    now,
  };
}

export function refreshTokenIfNeeded(accountId: string, now?: () => Date): Promise<TokenRefreshResult | 'not_due'> {
  return refreshTokenIfNeededWith(createTokenRefreshDeps(now), accountId);
}
