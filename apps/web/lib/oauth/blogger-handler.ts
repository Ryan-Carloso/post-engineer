'use client';

import { useQueryClient } from '@tanstack/react-query';
import type { BloggerAccountData, PublicAccountItem } from '@/lib/providers/registry';
import { useOAuthFlow } from './oauth-flow';
import type { OAuthPopupMessage } from './popup';

interface AccountsCachePayload {
  authenticated: boolean;
  accounts: PublicAccountItem[];
}

function bloggerAccountFromPayload(payload: OAuthPopupMessage): BloggerAccountData | null {
  const account = payload.account;
  if (typeof account !== 'object' || account === null) return null;
  const record = account as Record<string, unknown>;
  if (record.provider !== 'blogger') return null;
  if (typeof record.recordId !== 'string' || typeof record.providerAccountId !== 'string') return null;
  if (typeof record.blogUrl !== 'string') return null;
  const accountName = typeof record.accountName === 'string' ? record.accountName : null;
  const customDomain = typeof record.customDomain === 'string' ? record.customDomain : undefined;
  const profilePictureUrl = typeof record.profilePictureUrl === 'string' ? record.profilePictureUrl : undefined;
  return {
    provider: 'blogger',
    recordId: record.recordId,
    providerAccountId: record.providerAccountId,
    accountName,
    blogUrl: record.blogUrl,
    ...(customDomain === undefined ? {} : { customDomain }),
    ...(profilePictureUrl === undefined ? {} : { profilePictureUrl }),
    connectedAt: typeof record.connectedAt === 'number' ? record.connectedAt : Date.now(),
    lastUsed: typeof record.lastUsed === 'number' ? record.lastUsed : Date.now(),
  };
}

export function useBloggerOAuth() {
  const queryClient = useQueryClient();
  return useOAuthFlow({
    provider: 'blogger',
    startUrl: '/api/blogger-connect/start',
    popupTitle: 'Blogger OAuth',
    successType: 'blogger-oauth-success',
    errorType: 'blogger-oauth-error',
    queryKey: ['social-accounts'],
    onSuccess: (payload) => {
      const connected = bloggerAccountFromPayload(payload);
      if (connected === null) return;
      queryClient.setQueryData<AccountsCachePayload>(['social-accounts'], (current) => {
        if (current === undefined) return current;
        const exists = current.accounts.some(
          (account) => account.provider === 'blogger' && account.providerAccountId === connected.providerAccountId,
        );
        const accounts = exists
          ? current.accounts.map((account) => {
            if (account.provider === 'blogger' && account.providerAccountId === connected.providerAccountId) {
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
