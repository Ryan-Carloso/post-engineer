import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({
  logger: { generateLogId: () => 'log-1', info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  grantedScopesOf,
  missingYouTubeScopes,
  YOUTUBE_REQUIRED_SCOPES,
  YOUTUBE_SCOPE_NOT_GRANTED_MESSAGE,
  youtubeScopeNotGrantedError,
} from '@/lib/youtube-connect-scope';
import { GOOGLE_OAUTH_SCOPES } from '@/lib/youtube';

describe('youtube connect scopes', () => {
  it('requires only scopes the consent screen requests', () => {
    for (const scope of YOUTUBE_REQUIRED_SCOPES) {
      expect(GOOGLE_OAUTH_SCOPES).toContain(scope);
    }
  });

  it('parses granted scopes and reports the missing YouTube scopes', () => {
    const granted = 'openid  https://www.googleapis.com/auth/youtube.readonly';
    expect(grantedScopesOf(granted)).toEqual([
      'openid',
      'https://www.googleapis.com/auth/youtube.readonly',
    ]);
    expect(missingYouTubeScopes(granted)).toEqual([
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.force-ssl',
    ]);
  });

  it('returns no missing scopes on full consent', () => {
    expect(missingYouTubeScopes(YOUTUBE_REQUIRED_SCOPES.join(' '))).toEqual([]);
  });

  it('treats an absent scope field as unknown, not as partial consent', () => {
    expect(grantedScopesOf(undefined)).toBeNull();
    expect(grantedScopesOf('')).toBeNull();
    expect(missingYouTubeScopes(undefined)).toBeNull();
  });

  it('names the permission to tick and classifies as insufficient scopes', () => {
    expect(YOUTUBE_SCOPE_NOT_GRANTED_MESSAGE).toContain('tick the YouTube permission');
    const error = youtubeScopeNotGrantedError([...YOUTUBE_REQUIRED_SCOPES]);
    expect(error.message).toContain('YOUTUBE_SCOPE_NOT_GRANTED');
    expect(error.message).toContain('insufficient scopes');
  });
});
