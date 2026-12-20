'use client';

import { useOAuthFlow } from './oauth-flow';

export function useKickOAuth() {
  return useOAuthFlow({
    provider: 'kick',
    startUrl: '/api/kick-auth/start',
    popupTitle: 'Kick OAuth',
    successType: 'kick-oauth-success',
    errorType: 'kick-oauth-error',
    queryKey: ['social-accounts'],
  });
}
