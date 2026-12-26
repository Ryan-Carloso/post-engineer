import { describe, expect, it } from 'vitest';
import { SOCIAL_PROVIDERS } from '@/lib/contracts/providers';
import { FacebookError, InstagramApiError, TumblrError } from '@/lib/errors';
import { classifyUploadAccountError } from '@/lib/upload/account-error';
import {
  PROVIDER_ERROR_CATALOGS,
  classifyProviderError,
} from '@/lib/upload/provider-error-class';

const YOUTUBE_UPLOAD_LIMIT =
  'YouTube upload session failed (HTTP 400: uploadLimitExceeded: The user has exceeded the number of videos they may upload.)';

function httpError(message: string, status: number, providerCode?: number): Error {
  return Object.assign(new Error(message), { status, ...(providerCode === undefined ? {} : { providerCode }) });
}

describe('classifyProviderError', () => {
  it('has a catalog for every network the publisher can target', () => {
    expect(Object.keys(PROVIDER_ERROR_CATALOGS).sort()).toEqual([...SOCIAL_PROVIDERS].sort());
  });

  it('classifies the YouTube daily upload limit even though the HTTP status is 400', () => {
    expect(classifyProviderError({ message: YOUTUBE_UPLOAD_LIMIT, status: 400 })).toEqual({
      code: 'upload_limit',
      errorClass: 'upload_limit',
      requiresUser: false,
    });
    expect(classifyUploadAccountError(httpError(YOUTUBE_UPLOAD_LIMIT, 400)).errorCode).toBe('upload_limit');
  });

  it('treats quota, rate-limit reasons and HTTP 429 as an upload limit', () => {
    expect(classifyProviderError({ message: 'HTTP 403: quotaExceeded: exceeded your quota', status: 403 }).code).toBe('upload_limit');
    expect(classifyProviderError({ message: 'rateLimitExceeded', status: 403 }).code).toBe('upload_limit');
    expect(classifyProviderError({ message: 'userRateLimitExceeded', status: 403 }).code).toBe('upload_limit');
    expect(classifyProviderError({ message: 'too many requests', status: 400 }).code).toBe('upload_limit');
    expect(classifyProviderError({ message: '', status: 429 }).code).toBe('upload_limit');
    expect(classifyProviderError({ message: 'slow down', providerCode: 4 }).errorClass).toBe('upload_limit');
  });

  it('keeps server and network failures transient', () => {
    expect(classifyProviderError({ message: 'upstream', status: 503 })).toMatchObject({ code: 'transient', requiresUser: false });
    expect(classifyProviderError({ message: 'backendError', status: 500 }).code).toBe('transient');
    expect(classifyProviderError({ message: 'socket hang up' }).code).toBe('transient');
    expect(classifyProviderError({ message: 'fetch failed' }).code).toBe('transient');
    expect(classifyProviderError({ message: 'connect ECONNRESET' }).code).toBe('transient');
    expect(classifyProviderError({ message: 'request timed out' }).code).toBe('transient');
    expect(classifyProviderError({ message: 'odd', status: 302 }).code).toBe('transient');
  });

  it('marks expired tokens and revoked permission as something only the user can fix', () => {
    expect(classifyProviderError({ message: 'Unauthorized', status: 401 })).toEqual({
      code: 'token_expired',
      errorClass: 'auth',
      requiresUser: true,
    });
    expect(classifyProviderError({ message: 'invalid_grant', status: 400 }).errorClass).toBe('auth');
    expect(classifyProviderError({ message: 'The token has been revoked' }).code).toBe('token_expired');
    expect(classifyProviderError({ message: 'insufficientPermissions', status: 403 }).code).toBe(
      'insufficient_scopes',
    );
    expect(classifyProviderError({ message: 'Authenticated user account suspended', status: 403 })).toMatchObject({
      code: 'account_suspended',
      errorClass: 'account_suspended',
      requiresUser: true,
    });
    expect(classifyProviderError({ message: 'authenticatedUserAccountSuspended', status: 401 }).code).toBe(
      'account_suspended',
    );
    expect(classifyProviderError({ message: 'Request had insufficient scopes.', status: 403 })).toMatchObject({
      code: 'insufficient_scopes',
      requiresUser: true,
    });
  });

  it('marks invalid media, policy and length limits as a permanent content rejection', () => {
    expect(classifyProviderError({ message: 'HTTP 400: invalidTitle: title too long', status: 400 })).toMatchObject({
      code: 'content_rejected',
      requiresUser: true,
    });
    expect(classifyProviderError({ message: 'File exceeds the Telegram 50MB limit' }).code).toBe('content_rejected');
    expect(classifyProviderError({ message: 'LinkedIn video exceeds the 5 GB limit' }).code).toBe('content_rejected');
    expect(classifyProviderError({ message: 'A caption is required' }).code).toBe('content_rejected');
    expect(classifyProviderError({ message: 'File must be a video, a JPEG/PNG image or an audio file' }).code).toBe('content_rejected');
    expect(classifyProviderError({ message: 'blocked', providerCode: 368 }).errorClass).toBe('content_rejected');
    expect(classifyUploadAccountError('Caption is required', 'publish_rejected').errorCode).toBe('content_rejected');
  });

  it('leaves a 4xx it does not recognize as publish_rejected', () => {
    expect(classifyProviderError({ message: 'Media ID not found', status: 400 })).toEqual({
      code: 'publish_rejected',
      errorClass: 'unknown',
      requiresUser: false,
    });
    expect(classifyProviderError({ message: 'Forbidden', status: 403 }).code).toBe('publish_rejected');
    expect(classifyProviderError({ message: 'no permission', status: 403 }).code).toBe('publish_rejected');
    expect(classifyUploadAccountError(new InstagramApiError('Media ID not found', 400)).errorCode).toBe('publish_rejected');
    expect(classifyUploadAccountError(new FacebookError('no permission', 403, 100)).errorCode).toBe('publish_rejected');
    expect(classifyUploadAccountError(new FacebookError('too many actions', 403, 4)).errorCode).toBe('upload_limit');
    expect(classifyUploadAccountError(new FacebookError('too many actions', 403, 100)).errorCode).toBe('publish_rejected');
    expect(classifyUploadAccountError('bad media', 'publish_rejected').errorCode).toBe('publish_rejected');
  });

  it('lets a 401, 408, 429, or 5xx status win over wording that would otherwise be permanent', () => {
    expect(classifyProviderError({ message: 'upstream policy failure: caption is required', status: 503 }).code).toBe('transient');
    expect(classifyProviderError({ message: 'token expired', status: 408 }).code).toBe('transient');
    expect(classifyProviderError({ message: 'title too long', status: 500 }).code).toBe('transient');
    expect(classifyProviderError({ message: 'title too long', status: 401 }).code).toBe('token_expired');
    expect(classifyProviderError({ message: 'policy', status: 429 }).code).toBe('upload_limit');
    expect(
      classifyProviderError({
        message: 'YouTube upload session failed (HTTP 400: uploadLimitExceeded: quota)',
        status: 400,
      }).code,
    ).toBe('upload_limit');
  });

  it('does not treat the letters MB inside a word as a file-size limit', () => {
    expect(classifyProviderError({ message: 'Provider upload failed', status: 400 }).code).toBe('publish_rejected');
    expect(classifyProviderError({ message: 'request number 42 failed', status: 400 }).code).toBe('publish_rejected');
  });

  it('keeps Tumblr invalid_client out of the auth catalog so it never marks the account broken', () => {
    expect(PROVIDER_ERROR_CATALOGS.tumblr.auth).not.toContain('invalid_client');
    expect(
      classifyUploadAccountError(new TumblrError('invalid_client', 'Tumblr rejected the app client credentials.', 502)).errorCode,
    ).toBe('publish_rejected');
  });
});
