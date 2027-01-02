import 'server-only';

import { decryptJson, encryptJson } from '@/lib/token-crypto';
import type { WhopTokens } from './whop-client';
import { WhopServiceError } from './whop-errors';

export const refreshInFlight = new Map<string, Promise<string>>();

export interface WhopTokenContext {
  ownerId: string;
  businessId: string;
}

export function encryptWhopTokens(tokens: WhopTokens, context: WhopTokenContext): string {
  return encryptJson(
    {
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      expiry_date: tokens.expiresAt,
    },
    { purpose: 'whop-tokens', userId: context.ownerId, provider: 'whop', accountId: context.businessId },
  );
}

export function decryptWhopTokens(encrypted: string, context: WhopTokenContext): WhopTokens {
  const payload: unknown = decryptJson(encrypted, {
    purpose: 'whop-tokens',
    userId: context.ownerId,
    provider: 'whop',
    accountId: context.businessId,
  });
  if (typeof payload !== 'object' || payload === null) {
    throw new WhopServiceError('WHOP_NEEDS_RECONNECT', 'Whop connection needs reconnect.', 409);
  }
  const record = payload as { access_token?: unknown; refresh_token?: unknown; expiry_date?: unknown };
  const accessToken = record.access_token;
  const refreshToken = record.refresh_token;
  const expiry = record.expiry_date;
  if (typeof accessToken !== 'string' || typeof refreshToken !== 'string' || typeof expiry !== 'number') {
    throw new WhopServiceError('WHOP_NEEDS_RECONNECT', 'Whop connection needs reconnect.', 409);
  }
  return { accessToken, refreshToken, expiresAt: expiry };
}
