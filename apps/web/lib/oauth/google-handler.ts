'use client';

import { useOAuthFlow } from './oauth-flow';

export function useYouTubeOAuth() {
  return useOAuthFlow({
    provider: 'youtube',
    startUrl: '/api/google-oauth/start',
    popupTitle: 'YouTube OAuth',
    successType: 'youtube-oauth-success',
    errorType: 'youtube-oauth-error',
    queryKey: ['social-accounts'],
  });
}
