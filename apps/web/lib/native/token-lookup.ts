import 'server-only';

import { getValidFanvueAccessToken } from '@/lib/fanvue-tokens';
import type { NativeTokenRequest } from '@/lib/native/adapter';
import type { NativeNetwork } from '@/lib/native/types';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { getAuthenticatedClient } from '@/lib/upload/handlers';

async function youtubeToken(request: NativeTokenRequest): Promise<string> {
  const client = await getAuthenticatedClient(request.userId, request.accountId);
  const { token } = await client.getAccessToken();
  if (typeof token !== 'string' || token === '') throw new Error('YouTube returned no access token for this account');
  return token;
}

async function facebookToken(request: NativeTokenRequest): Promise<string> {
  const supabase = createSupabaseServiceClient();
  const { tokens } = await getSocialAccountTokens(supabase, request.userId, 'facebook', request.accountId);
  const token = tokens.access_token;
  if (typeof token !== 'string' || token === '') throw new Error('Facebook Page token not found');
  return token;
}

async function fanvueToken(request: NativeTokenRequest): Promise<string> {
  return getValidFanvueAccessToken(createSupabaseServiceClient(), request.userId, request.accountId);
}

const LOOKUPS: Record<NativeNetwork, (request: NativeTokenRequest) => Promise<string>> = {
  youtube: youtubeToken,
  facebook: facebookToken,
  fanvue: fanvueToken,
};

export async function resolveNativeToken(network: NativeNetwork, request: NativeTokenRequest): Promise<string> {
  return LOOKUPS[network](request);
}
