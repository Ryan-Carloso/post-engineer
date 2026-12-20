'use client';

import { useOAuthFlow } from './oauth-flow';

export function useLinkedInOAuth() {
  return useOAuthFlow({
    provider: 'linkedin',
    startUrl: '/api/linkedin-auth/start',
    popupTitle: 'LinkedIn OAuth',
    successType: 'linkedin-oauth-success',
    errorType: 'linkedin-oauth-error',
    queryKey: ['social-accounts'],
  });
}
