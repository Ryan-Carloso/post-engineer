'use client';

import { usePinterestBoardDialog } from '@/lib/pinterest-boards';
import { useOAuthFlow } from './oauth-flow';

function connectedAccountId(account: unknown): string | null {
  if (typeof account !== 'object' || account === null || !('providerAccountId' in account)) return null;
  return typeof account.providerAccountId === 'string' ? account.providerAccountId : null;
}

export function usePinterestOAuth() {
  const openBoardDialog = usePinterestBoardDialog((state) => state.open);
  return useOAuthFlow({
    provider: 'pinterest',
    startUrl: '/api/pinterest-auth/start',
    popupTitle: 'Pinterest OAuth',
    successType: 'pinterest-oauth-success',
    errorType: 'pinterest-oauth-error',
    queryKey: ['social-accounts'],
    onSuccess: ({ account }) => {
      const accountId = connectedAccountId(account);
      if (accountId !== null) openBoardDialog({ accountId, onlyIfMissing: true });
    },
  });
}
