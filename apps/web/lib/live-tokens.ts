import 'server-only';

import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { getAuthenticatedClient } from '@/lib/upload/handlers';
import { getValidKickAccessToken } from '@/lib/kick-tokens';
import type { LiveProvider } from '@/lib/contracts/live';

export async function liveAccessToken(
  userId: string,
  provider: Exclude<LiveProvider, 'rumble'>,
  accountId: string,
): Promise<string> {
  if (provider === 'youtube') {
    const client = await getAuthenticatedClient(userId, accountId);
    const { token } = await client.getAccessToken();
    if (typeof token !== 'string' || token === '') {
      throw new Error('YouTube access token is missing. Reconnect the YouTube account.');
    }
    return token;
  }
  if (provider === 'kick') {
    return getValidKickAccessToken(createSupabaseServiceClient(), userId, accountId);
  }
  const { tokens } = await getSocialAccountTokens(
    createSupabaseServiceClient(),
    userId,
    'facebook',
    accountId,
  );
  if (typeof tokens.access_token !== 'string' || tokens.access_token === '') {
    throw new Error('Facebook access token is missing. Reconnect the Facebook Page.');
  }
  return tokens.access_token;
}
