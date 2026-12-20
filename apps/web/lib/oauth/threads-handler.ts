'use client';

import { useOAuthFlow } from './oauth-flow';

export function useThreadsOAuth() {
  return useOAuthFlow({
    provider: 'threads',
    startUrl: '/api/threads-auth/start',
    popupTitle: 'Threads OAuth',
    successType: 'threads-oauth-success',
    errorType: 'threads-oauth-error',
    queryKey: ['social-accounts'],
  });
}
