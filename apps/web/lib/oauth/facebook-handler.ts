'use client';

import { useOAuthFlow } from './oauth-flow';

export function useFacebookOAuth() {
  return useOAuthFlow({
    provider: 'facebook',
    startUrl: '/api/facebook-auth/start',
    popupTitle: 'Facebook OAuth',
    successType: 'facebook-oauth-success',
    errorType: 'facebook-oauth-error',
    queryKey: ['social-accounts'],
  });
}
