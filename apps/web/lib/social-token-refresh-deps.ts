import 'server-only';

import { isUnauthorizedError } from '@/lib/account-break';
import { trackApiEvent } from '@/lib/analytics';
import { syncTokenAlarm } from '@/lib/dispatch/token-alarm';
import { InstagramService } from '@/lib/instagram';
import { logger } from '@/lib/logger';
import { notifyAccountBreak } from '@/lib/owner-alert-mail';
import { refreshAccountTokenNowWith, refreshTokenIfNeededWith, type TokenRefreshDeps, type TokenRefreshResult } from '@/lib/social-token-refresh';
import { createTokenRefreshStore } from '@/lib/social-token-refresh-store';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { refreshThreadsToken } from '@/lib/threads';
import { refreshBloggerTokenFromPayload } from '@/lib/blogger';
import { refreshFacebookTokenFromPayload } from '@/lib/facebook';
import { refreshFanvueTokenFromPayload } from '@/lib/fanvue';
import { refreshPinterestTokenFromPayload } from '@/lib/pinterest';
import { refreshYoutubeTokenFromPayload } from '@/lib/youtube';
import { refreshTumblrTokenFromPayload } from '@/lib/tumblr';
import { refreshLinkedInTokenFromPayload } from '@/lib/linkedin';
import { recordAccountBreakReason } from '@/lib/account-break-reason';
import { markAccountNeedsReconnect } from '@/lib/account-needs-reconnect';

export function createTokenRefreshDeps(now: () => Date = () => new Date()): TokenRefreshDeps {
  return {
    store: createTokenRefreshStore(createSupabaseServiceClient()),
    refreshers: {
      youtube: async (tokens) => refreshYoutubeTokenFromPayload(tokens),
      instagram: async (tokens) => {
        const accessToken = typeof tokens.access_token === 'string' ? tokens.access_token : '';
        const token = await new InstagramService().refreshLongLivedToken(accessToken);
        return { accessToken: token.accessToken, expiresInSeconds: token.expiresIn };
      },
      threads: async (tokens) => {
        const accessToken = typeof tokens.access_token === 'string' ? tokens.access_token : '';
        const token = await refreshThreadsToken(accessToken);
        return { accessToken: token.access_token, expiresInSeconds: token.expires_in };
      },
      facebook: async (tokens, candidate) => refreshFacebookTokenFromPayload(tokens, candidate.providerAccountId),
      pinterest: async (tokens) => refreshPinterestTokenFromPayload(tokens),
      fanvue: async (tokens) => refreshFanvueTokenFromPayload(tokens),
      blogger: async (tokens) => refreshBloggerTokenFromPayload(tokens),
      tumblr: async (tokens) => refreshTumblrTokenFromPayload(tokens),
      linkedin: async (tokens) => refreshLinkedInTokenFromPayload(tokens),
    },
    isUnauthorized: isUnauthorizedError,
    reportBroken: async (candidate, error) => {
      try {
        await markAccountNeedsReconnect(candidate.userId, candidate.provider, candidate.providerAccountId);
        await recordAccountBreakReason(candidate.userId, candidate.provider, candidate.providerAccountId, error);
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
    rearm: (accountId, expiresAt, provider) => syncTokenAlarm(accountId, expiresAt, provider),
    track: trackApiEvent,
    logger,
    now,
  };
}

export function refreshTokenIfNeeded(accountId: string, now?: () => Date): Promise<TokenRefreshResult | 'not_due'> {
  return refreshTokenIfNeededWith(createTokenRefreshDeps(now), accountId);
}

export function refreshAccountTokenNow(accountId: string, now?: () => Date): Promise<TokenRefreshResult> {
  return refreshAccountTokenNowWith(createTokenRefreshDeps(now), accountId);
}
