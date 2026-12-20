'use client';

import { useQueryClient } from '@tanstack/react-query';
import type { PublicAccountItem, TumblrAccountData } from '@/lib/providers/registry';
import { useOAuthFlow } from './oauth-flow';
import type { OAuthPopupMessage } from './popup';

interface AccountsCachePayload {
  authenticated: boolean;
  accounts: PublicAccountItem[];
}

function tumblrAccountFromPayload(payload: OAuthPopupMessage): TumblrAccountData | null {
  const account = payload.account;
  if (typeof account !== 'object' || account === null) return null;
  const record = account as Record<string, unknown>;
  if (record.provider !== 'tumblr') return null;
  if (typeof record.recordId !== 'string' || typeof record.providerAccountId !== 'string') return null;
  if (typeof record.blogIdentifier !== 'string' || typeof record.blogName !== 'string') return null;
  const accountName = typeof record.accountName === 'string' ? record.accountName : null;
  const blogTitle = typeof record.blogTitle === 'string' ? record.blogTitle : null;
  const profilePictureUrl = typeof record.profilePictureUrl === 'string' ? record.profilePictureUrl : undefined;
  return {
    provider: 'tumblr',
    recordId: record.recordId,
    providerAccountId: record.providerAccountId,
    accountName,
    blogIdentifier: record.blogIdentifier,
    blogName: record.blogName,
    blogTitle,
    ...(profilePictureUrl === undefined ? {} : { profilePictureUrl }),
    connectedAt: typeof record.connectedAt === 'number' ? record.connectedAt : Date.now(),
    lastUsed: typeof record.lastUsed === 'number' ? record.lastUsed : Date.now(),
  };
}

export function useTumblrOAuth() {
  const queryClient = useQueryClient();
  return useOAuthFlow({
    provider: 'tumblr',
    startUrl: '/api/tumblr-connect/start',
    popupTitle: 'Tumblr OAuth',
    successType: 'tumblr-oauth-success',
    errorType: 'tumblr-oauth-error',
    queryKey: ['social-accounts'],
    onSuccess: (payload) => {
      const connected = tumblrAccountFromPayload(payload);
      if (connected === null) return;
      queryClient.setQueryData<AccountsCachePayload>(['social-accounts'], (current) => {
        if (current === undefined) return current;
        const exists = current.accounts.some(
          (account) => account.provider === 'tumblr' && account.providerAccountId === connected.providerAccountId,
        );
        const accounts = exists
          ? current.accounts.map((account) => {
            if (account.provider === 'tumblr' && account.providerAccountId === connected.providerAccountId) {
              return connected;
            }
            return account;
          })
          : [...current.accounts, connected];
        return { ...current, accounts };
      });
    },
  });
}
