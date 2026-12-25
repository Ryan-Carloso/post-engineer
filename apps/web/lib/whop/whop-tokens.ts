import 'server-only';

import { decryptJson, encryptJson } from '@/lib/token-crypto';
import type { WhopTokens } from './whop-client';
import { WhopServiceError } from './whop-errors';

export const refreshInFlight = new Map<string, Promise<string>>();

export function encryptWhopTokens(tokens: WhopTokens): string {
  return encryptJson({
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
    expiry_date: tokens.expiresAt,
  });
}

export function decryptWhopTokens(encrypted: string): WhopTokens {
  const payload = decryptJson(encrypted);
  const accessToken = payload.access_token;
  const refreshToken = payload.refresh_token;
  const expiry = payload.expiry_date;
  if (typeof accessToken !== 'string' || typeof refreshToken !== 'string' || typeof expiry !== 'number') {
    throw new WhopServiceError('WHOP_NEEDS_RECONNECT', 'Whop connection needs reconnect.', 409);
  }
  return { accessToken, refreshToken, expiresAt: expiry };
}
