import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import { getSocialAccountTokens, updateSocialAccountTokens } from '@/lib/social-accounts';
import { refreshKickAccessToken } from '@/lib/kick';
import { KickError } from '@/lib/errors';

export async function getValidKickAccessToken(
  supabase: SupabaseClient<Database>,
  ownerUserId: string,
  accountId: string,
): Promise<string> {
  const { tokens } = await getSocialAccountTokens(supabase, ownerUserId, 'kick', accountId);
  const accessToken = tokens.access_token;
  if (typeof accessToken !== 'string' || accessToken === '') {
    throw new KickError('KICK_TOKEN_FAILED: Kick token not found. Reconnect the Kick account.', 401);
  }
  if (typeof tokens.expiry_date === 'number' && Date.now() >= tokens.expiry_date) {
    if (typeof tokens.refresh_token !== 'string' || tokens.refresh_token === '') {
      throw new KickError('KICK_TOKEN_FAILED: Kick token expired. Please reconnect the account.', 401);
    }
    const refreshed = await refreshKickAccessToken(tokens.refresh_token);
    await updateSocialAccountTokens(supabase, ownerUserId, 'kick', accountId, {
      access_token: refreshed.accessToken,
      refresh_token: refreshed.refreshToken ?? tokens.refresh_token,
      token_type: refreshed.tokenType,
      expiry_date: Date.now() + refreshed.expiresIn * 1000,
    });
    return refreshed.accessToken;
  }
  return accessToken;
}
