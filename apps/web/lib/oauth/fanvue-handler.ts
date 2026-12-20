'use client';

import { useOAuthFlow } from './oauth-flow';

export function useFanvueOAuth() {
  return useOAuthFlow({
    provider: 'fanvue',
    startUrl: '/api/fanvue-auth/start',
    popupTitle: 'Fanvue OAuth',
    successType: 'fanvue-oauth-success',
    errorType: 'fanvue-oauth-error',
    queryKey: ['social-accounts'],
  });
}
