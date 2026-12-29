import { describe, expect, it } from 'vitest';
import { classifyAccountBreak, isMetaAppReviewPending, isServerMisconfig, isUnauthorizedError } from '@/lib/account-break';
import { InstagramApiError, TumblrError } from '@/lib/errors';

describe('classifyAccountBreak', () => {
  it('treats a short GCM tag as an undecryptable token', () => {
    expect(classifyAccountBreak(new Error('Invalid authentication tag length: 2'))).toBe('token_undecryptable');
  });

  it('treats TokenDecryptError and the other decrypt failures as undecryptable', () => {
    const wrapped = new Error('Unsupported state or unable to authenticate data');
    wrapped.name = 'TokenDecryptError';
    expect(classifyAccountBreak(wrapped)).toBe('token_undecryptable');
    expect(classifyAccountBreak(new Error('Invalid encrypted token format or version'))).toBe('token_undecryptable');
    expect(classifyAccountBreak(new Error('Decrypted payload is not an object'))).toBe('token_undecryptable');
  });

  it('treats a 401 and a dead provider credential as unauthorized', () => {
    expect(classifyAccountBreak({ response: { status: 401 } })).toBe('unauthorized');
    expect(classifyAccountBreak(new Error('Unauthorized'))).toBe('unauthorized');
    expect(classifyAccountBreak({ name: 'BlueskyError', code: 'invalid_credentials' })).toBe('unauthorized');
  });

  it('classifies Ghost failures by their typed code', () => {
    expect(classifyAccountBreak({ name: 'GhostError', code: 'unauthorized' })).toBe('unauthorized');
    expect(classifyAccountBreak({ name: 'GhostError', code: 'invalid_key' })).toBe('unauthorized');
    expect(classifyAccountBreak({ name: 'GhostError', code: 'forbidden' })).toBe('insufficient_scopes');
    expect(classifyAccountBreak({ name: 'GhostError', code: 'not_found' })).toBe('invalid_site_url');
    expect(classifyAccountBreak({ name: 'GhostError', code: 'invalid_url' })).toBe('invalid_site_url');
    expect(classifyAccountBreak({ name: 'GhostError', code: 'url_not_allowed' })).toBe('invalid_site_url');
    expect(classifyAccountBreak({ name: 'GhostError', code: 'invalid_response' })).toBe('invalid_site_url');
    expect(classifyAccountBreak({ name: 'GhostError', code: 'rate_limited' })).toBeNull();
    expect(classifyAccountBreak({ name: 'GhostError', code: 'timeout' })).toBeNull();
  });

  it('treats Bluesky email_not_verified as its own class', () => {
    expect(classifyAccountBreak({ name: 'BlueskyError', code: 'email_not_verified' })).toBe('email_not_verified');
  });

  it('does not email a server key misconfiguration', () => {
    expect(classifyAccountBreak(new Error('TOKEN_ENCRYPTION_KEY is not defined'))).toBeNull();
    expect(classifyAccountBreak(new Error('TOKEN_ENCRYPTION_KEY must decode to exactly 32 bytes (AES-256)'))).toBeNull();
    const wrapped = new Error('TOKEN_ENCRYPTION_KEY is not defined');
    wrapped.name = 'TokenDecryptError';
    expect(classifyAccountBreak(wrapped)).toBeNull();
  });

  it('treats a Tumblr invalid_client as a server misconfiguration, never a broken account', () => {
    const error = new TumblrError('invalid_client', 'Tumblr rejected the app client credentials.', 502);
    expect(isUnauthorizedError(error)).toBe(false);
    expect(isServerMisconfig(error)).toBe(true);
    expect(classifyAccountBreak(error)).toBeNull();
  });

  it('does not treat a Tumblr HTML or WAF rejection as a credential break', () => {
    const html = new TumblrError('api_error', 'Tumblr returned an HTML page', 403);
    expect(isUnauthorizedError(html)).toBe(false);
    expect(classifyAccountBreak(html)).toBeNull();
    const redirect = new TumblrError('redirect_blocked', 'Tumblr redirected the request', 401);
    expect(isUnauthorizedError(redirect)).toBe(false);
    const rejected = new TumblrError('api_error', 'Tumblr rejected the API request.', 401);
    expect(isUnauthorizedError(rejected)).toBe(true);
  });

  it('treats a suspended account and missing scopes as their own classes', () => {
    const suspended = new Error(
      'The YouTube account of the authenticated user is suspended. In case the authenticated user is acting on behalf of another Google account, then this error refers to the latter.',
    ) as Error & { code: number };
    suspended.code = 403;
    expect(classifyAccountBreak(suspended)).toBe('account_suspended');
    const scopes = new Error('Request had insufficient authentication scopes.') as Error & { code: number };
    scopes.code = 403;
    expect(classifyAccountBreak(scopes)).toBe('insufficient_scopes');
  });

  it('treats a Meta app-review or testers rejection as our misconfiguration, never a broken account', () => {
    const message =
      'THREADS_TOKEN_FAILED: This action requires the threads_basic permission. You must submit for app review, or your user must be in the list of Threads testers.';
    for (const name of ['ThreadsError', 'FacebookError', 'InstagramApiError']) {
      const error = Object.assign(new Error(message), { name });
      expect(isMetaAppReviewPending(error)).toBe(true);
      expect(isServerMisconfig(error)).toBe(true);
      expect(classifyAccountBreak(error)).toBeNull();
    }
    expect(isMetaAppReviewPending(Object.assign(new Error(message), { name: 'PinterestError' }))).toBe(false);
    expect(isMetaAppReviewPending(Object.assign(new Error('THREADS_TOKEN_FAILED: status 400'), { name: 'ThreadsError' }))).toBe(false);
  });

  it('treats the Instagram code 100 unsupported-get rejection as app review pending', () => {
    const message = 'Unsupported request - method type: get';
    const error = new InstagramApiError(message, 400, undefined, 100);
    expect(isMetaAppReviewPending(error)).toBe(true);
    expect(isServerMisconfig(error)).toBe(true);
    expect(classifyAccountBreak(error)).toBeNull();
    expect(isMetaAppReviewPending(new InstagramApiError(message, 400, undefined, 190))).toBe(false);
    expect(isMetaAppReviewPending(new InstagramApiError(message, 400))).toBe(false);
    expect(isMetaAppReviewPending(new InstagramApiError('Some other Meta failure', 400, undefined, 100))).toBe(false);
    expect(
      isMetaAppReviewPending(Object.assign(new Error(message), { name: 'PinterestError', providerCode: 100 })),
    ).toBe(false);
  });

  it('ignores 403, 500, and ordinary failures', () => {
    expect(classifyAccountBreak({ response: { status: 403 } })).toBeNull();
    expect(classifyAccountBreak({ response: { status: 500 } })).toBeNull();
    expect(classifyAccountBreak(new Error('socket hang up'))).toBeNull();
    expect(classifyAccountBreak(new Error('token revoked'))).toBeNull();
    expect(classifyAccountBreak(new Error('YOUTUBE_CHANNEL_NOT_FOUND'))).toBeNull();
  });
});
