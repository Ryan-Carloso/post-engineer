'use client';

import { useOAuthFlow } from './oauth-flow';

export function usePinterestOAuth() {
  return useOAuthFlow({
    provider: 'pinterest',
    startUrl: '/api/pinterest-auth/start',
    popupTitle: 'Pinterest OAuth',
    successType: 'pinterest-oauth-success',
    errorType: 'pinterest-oauth-error',
    queryKey: ['social-accounts'],
  });
}
