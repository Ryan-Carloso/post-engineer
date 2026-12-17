'use client';

import { useOAuthFlow } from './oauth-flow';

export function useKickOAuth() {
  return useOAuthFlow({
    startUrl: '/api/kick-auth/start',
    popupTitle: 'Kick OAuth',
    successType: 'kick-oauth-success',
    errorType: 'kick-oauth-error',
    queryKey: ['social-accounts'],
  });
}
