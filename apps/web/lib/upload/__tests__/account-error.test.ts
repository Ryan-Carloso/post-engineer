import { describe, expect, it } from 'vitest';
import { BlueskyError } from '@/lib/bluesky';
import { AccountNotFoundError, AuthError, FacebookError, GhostError, InstagramApiError, ThreadsError, TumblrError, ValidationError, WordpressError, DevtoError } from '@/lib/errors';
import { ThreespeakError } from '@/lib/threespeak';
import { accountFailure, classifyUploadAccountError, providerAccountFailure } from '@/lib/upload/account-error';

function httpError(message: string, status: number): Error {
  return Object.assign(new Error(message), { response: { status } });
}

describe('classifyUploadAccountError', () => {
  it('keeps the Bluesky email code', () => {
    expect(classifyUploadAccountError(new BlueskyError('email_not_verified', 'Bluesky email is not verified.'))).toEqual({
      error: 'Bluesky email is not verified.',
      errorCode: 'email_not_verified',
    });
  });

  it('maps other typed Bluesky codes', () => {
    expect(classifyUploadAccountError(new BlueskyError('invalid_credentials', 'bad app password')).errorCode).toBe('token_expired');
    expect(classifyUploadAccountError(new BlueskyError('rate_limited', 'slow down')).errorCode).toBe('upload_limit');
    expect(classifyUploadAccountError(new BlueskyError('post_failed', 'boom')).errorCode).toBe('transient');
  });

  it.each([
    [429, 'upload_limit'],
    [401, 'token_expired'],
    [408, 'transient'],
    [500, 'transient'],
    [503, 'transient'],
    [400, 'publish_rejected'],
    [403, 'publish_rejected'],
    [413, 'publish_rejected'],
  ] as const)('classifies a Bluesky HTTP %i failure by its status property', (status, errorCode) => {
    const error = new BlueskyError('post_failed', `Bluesky post failed (${status})`, {
      status,
      detail: `post: HTTP ${status} UpstreamError: upstream said no`,
    });
    expect(classifyUploadAccountError(error)).toEqual({
      error: `Bluesky post failed (${status})`,
      errorCode,
      detail: `post: HTTP ${status} UpstreamError: upstream said no`,
    });
  });

  it('keeps typed Bluesky codes ahead of the HTTP status', () => {
    expect(
      classifyUploadAccountError(new BlueskyError('email_not_verified', 'Bluesky email is not verified.', { status: 401 })).errorCode,
    ).toBe('email_not_verified');
    expect(
      classifyUploadAccountError(new BlueskyError('invalid_credentials', 'bad app password', { status: 500 })).errorCode,
    ).toBe('token_expired');
    expect(
      classifyUploadAccountError(new BlueskyError('rate_limited', 'slow down', { status: 503, retryAfterSeconds: 60 })),
    ).toEqual({ error: 'slow down', errorCode: 'upload_limit', retryAfterSeconds: 60 });
  });

  it('carries detail and retry-after from a remote timeout that names its last check error', () => {
    const error = Object.assign(new Error('Bluesky video job was still processing after 11 checks'), {
      name: 'RemoteTimeoutError',
      status: 429,
      detail: 'video job status poll: HTTP 429 RateLimitExceeded: Rate Limit Exceeded',
      retryAfterSeconds: 90,
    });
    expect(classifyUploadAccountError(error)).toEqual({
      error: 'Bluesky video job was still processing after 11 checks',
      errorCode: 'upload_limit',
      detail: 'video job status poll: HTTP 429 RateLimitExceeded: Rate Limit Exceeded',
      retryAfterSeconds: 90,
    });
  });

  it('maps a missing Tumblr post id to publish_unknown', () => {
    expect(
      classifyUploadAccountError(new TumblrError('publish_unknown', 'Tumblr created the post but returned no post id.', 502)).errorCode,
    ).toBe('publish_unknown');
  });

  it('maps a Tumblr invalid_client app misconfiguration to publish_rejected, not token_expired', () => {
    expect(
      classifyUploadAccountError(new TumblrError('invalid_client', 'Tumblr rejected the app client credentials.', 502)).errorCode,
    ).toBe('publish_rejected');
  });

  it('maps a dead 3Speak posting key to token_expired', () => {
    expect(classifyUploadAccountError(new ThreespeakError('invalid_credentials', 'Invalid Hive posting key.')).errorCode).toBe('token_expired');
    expect(classifyUploadAccountError(new ThreespeakError('upload_failed', '3Speak upload failed', { status: 503 })).errorCode).toBe('transient');
  });

  it('maps Hive RC mana to rc_quota and upgrades a generic rejection to it', () => {
    const error = new ThreespeakError('rc_quota', 'Hive RC mana is insufficient for this post.', { detail: 'has_mana' });
    expect(classifyUploadAccountError(error)).toEqual({
      error: 'Hive RC mana is insufficient for this post.',
      errorCode: 'rc_quota',
      detail: 'has_mana',
    });
    expect(classifyUploadAccountError(error, 'publish_rejected').errorCode).toBe('rc_quota');
  });

  it('maps a 3Speak failure whose detail carries has_mana to rc_quota, whatever its own code', () => {
    const detail = 'payer has not enough RC mana for transaction:has_mana: Account: projeto-europa has 1 RC, needs 2 RC';
    for (const code of ['publish_failed', 'upload_failed'] as const) {
      const error = new ThreespeakError(code, '3Speak step failed.', { detail });
      expect(classifyUploadAccountError(error)).toMatchObject({ errorCode: 'rc_quota', detail });
      expect(classifyUploadAccountError(error, 'publish_rejected').errorCode).toBe('rc_quota');
    }
  });

  it('carries 3Speak Hive detail into the account failure', () => {
    expect(
      accountFailure('alice', new ThreespeakError('publish_failed', 'Hive request failed.', { detail: 'node exploded' })),
    ).toEqual({
      accountId: 'alice',
      success: false,
      error: 'Hive request failed.',
      errorCode: 'transient',
      detail: 'node exploded',
    });
  });

  it('maps local validation to content_rejected', () => {
    expect(classifyUploadAccountError(new ValidationError('No video file was sent')).errorCode).toBe('content_rejected');
    expect(classifyUploadAccountError(new ValidationError('FILE_TOO_LARGE')).errorCode).toBe('content_rejected');
  });

  it('carries the local rejection reason as detail so terminal events are diagnosable', () => {
    expect(accountFailure('', 'Image exceeds the Bluesky 1 MB limit', 'content_rejected')).toEqual({
      accountId: '',
      success: false,
      error: 'Image exceeds the Bluesky 1 MB limit',
      errorCode: 'content_rejected',
      detail: 'Image exceeds the Bluesky 1 MB limit',
    });
    expect(classifyUploadAccountError(new ValidationError('No video file was sent'))).toEqual({
      error: 'No video file was sent',
      errorCode: 'content_rejected',
      detail: 'No video file was sent',
    });
    expect(classifyUploadAccountError('Caption is required', 'publish_rejected')).toEqual({
      error: 'Caption is required',
      errorCode: 'content_rejected',
      detail: 'Caption is required',
    });
  });

  it('never promotes a generic error message or a non-content string to detail', () => {
    expect(accountFailure('a1', new Error('remote body token=SECRET123'), 'content_rejected')).toEqual({
      accountId: 'a1',
      success: false,
      error: 'remote body token=SECRET123',
      errorCode: 'content_rejected',
    });
    expect(accountFailure('', '   ', 'content_rejected')).toEqual({
      accountId: '',
      success: false,
      error: '   ',
      errorCode: 'content_rejected',
    });
    expect(classifyUploadAccountError('account disconnected')).toEqual({
      error: 'account disconnected',
      errorCode: 'transient',
    });
  });

  it('maps typed Dev.to errors to account codes', () => {
    expect(classifyUploadAccountError(new DevtoError('invalid_credentials', 'rejected', 401)).errorCode).toBe('token_expired');
    expect(classifyUploadAccountError(new DevtoError('content_rejected', 'rejected', 422)).errorCode).toBe('content_rejected');
    expect(classifyUploadAccountError(new DevtoError('rate_limited', 'slow down', 429, 30)).errorCode).toBe('upload_limit');
    expect(classifyUploadAccountError(new DevtoError('publish_unknown', 'maybe', 504)).errorCode).toBe('publish_unknown');
    expect(classifyUploadAccountError(new DevtoError('transient', 'upstream', 503)).errorCode).toBe('transient');
    expect(classifyUploadAccountError(new DevtoError('invalid_response', 'bad shape', 502)).errorCode).toBe('transient');
  });

  it('maps a removed account and auth errors to user codes', () => {
    expect(classifyUploadAccountError(new AccountNotFoundError('Social account not found for threads/x')).errorCode).toBe('disconnected');
    expect(classifyUploadAccountError(new AuthError('Account x not found', 'account_not_found')).errorCode).toBe('disconnected');
    expect(classifyUploadAccountError(new AuthError('Failed to load account token', 'invalid_token')).errorCode).toBe('token_expired');
  });

  it.each([
    ['unauthorized', 'token_expired'],
    ['forbidden', 'insufficient_scopes'],
    ['not_found', 'invalid_site_url'],
    ['invalid_url', 'invalid_site_url'],
    ['url_not_allowed', 'invalid_site_url'],
    ['invalid_response', 'invalid_site_url'],
    ['invalid_key', 'token_expired'],
    ['content_rejected', 'content_rejected'],
    ['too_large', 'content_rejected'],
    ['rate_limited', 'upload_limit'],
    ['transient', 'transient'],
    ['timeout', 'transient'],
    ['publish_unknown', 'publish_unknown'],
  ] as const)('maps a typed GhostError(%s) to %s', (ghostCode, expected) => {
    const error = new GhostError(ghostCode, `Ghost failure: ${ghostCode}`);
    const classified = classifyUploadAccountError(error);
    expect(classified.errorCode).toBe(expected);
    expect(classified.error).toBe(error.message);
  });

  it('carries a positive Ghost Retry-After and drops non-positive values', () => {
    expect(classifyUploadAccountError(new GhostError('rate_limited', 'slow down', 429, 120))).toEqual({
      error: 'slow down',
      errorCode: 'upload_limit',
      retryAfterSeconds: 120,
    });
    expect(classifyUploadAccountError(new GhostError('transient', 'busy', 503, 45))).toEqual({
      error: 'busy',
      errorCode: 'transient',
      retryAfterSeconds: 45,
    });
    for (const retryAfterSeconds of [0, -1, Number.NaN]) {
      expect(classifyUploadAccountError(new GhostError('rate_limited', 'slow down', 429, retryAfterSeconds))).toEqual({
        error: 'slow down',
        errorCode: 'upload_limit',
      });
    }
    expect(accountFailure('site-1', new GhostError('rate_limited', 'slow down', 429, 30))).toEqual({
      accountId: 'site-1',
      success: false,
      error: 'slow down',
      errorCode: 'upload_limit',
      retryAfterSeconds: 30,
    });
  });

  it('maps a dead Meta token (HTTP 400 + code 190) to token_expired, not publish_rejected', () => {
    const message = 'Error validating access token: The session has been invalidated.';
    expect(classifyUploadAccountError(new InstagramApiError(message, 400, undefined, 190)).errorCode).toBe('token_expired');
    expect(classifyUploadAccountError(new FacebookError(message, 400, 190)).errorCode).toBe('token_expired');
    expect(classifyUploadAccountError(new ThreadsError(message, 400, 190)).errorCode).toBe('token_expired');
  });

  it('keeps a Meta 400 without a provider code as publish_rejected', () => {
    expect(classifyUploadAccountError(new InstagramApiError('Media ID not found', 400)).errorCode).toBe('publish_rejected');
    expect(classifyUploadAccountError(new FacebookError('no permission', 403, 100)).errorCode).toBe('publish_rejected');
  });

  it('uses the HTTP status, and a known provider reason in the message when one is there', () => {
    expect(classifyUploadAccountError(httpError('Media ID not found', 400)).errorCode).toBe('publish_rejected');
    expect(classifyUploadAccountError(httpError('credential service unavailable', 503)).errorCode).toBe('transient');
    expect(classifyUploadAccountError(httpError('upload URL expired', 429)).errorCode).toBe('upload_limit');
    expect(classifyUploadAccountError(httpError('Unauthorized', 401)).errorCode).toBe('token_expired');
    expect(classifyUploadAccountError(httpError('Forbidden', 403)).errorCode).toBe('publish_rejected');
    expect(classifyUploadAccountError(httpError('odd', 302)).errorCode).toBe('transient');
    expect(
      classifyUploadAccountError(
        httpError(
          'YouTube upload session failed (HTTP 400: uploadLimitExceeded: The user has exceeded the number of videos they may upload.)',
          400,
        ),
      ).errorCode,
    ).toBe('upload_limit');
  });

  it('maps WordPress errors to credential, permission, API, media, limit and transient codes', () => {
    expect(
      classifyUploadAccountError(new WordpressError('invalid_credential', 'WordPress rejected the username or Application Password.', { statusCode: 401 })).errorCode,
    ).toBe('token_expired');
    expect(
      classifyUploadAccountError(new WordpressError('permission_denied', 'No permission', { statusCode: 403 })).errorCode,
    ).toBe('permission_denied');
    for (const code of ['rest_disabled', 'invalid_url', 'insecure_url', 'unsafe_host', 'cross_origin_redirect', 'invalid_rest_link', 'port_blocked', 'invalid_response', 'redirect_not_followed'] as const) {
      expect(classifyUploadAccountError(new WordpressError(code, 'broken site')).errorCode).toBe('provider_unavailable');
    }
    expect(classifyUploadAccountError(new WordpressError('media_rejected', 'too big')).errorCode).toBe('content_rejected');
    expect(classifyUploadAccountError(new WordpressError('content_rejected', 'bad post')).errorCode).toBe('content_rejected');
    expect(classifyUploadAccountError(new WordpressError('rate_limited', 'slow down')).errorCode).toBe('upload_limit');
    expect(classifyUploadAccountError(new WordpressError('server_error', '500')).errorCode).toBe('transient');
    expect(classifyUploadAccountError(new WordpressError('network_error', 'down')).errorCode).toBe('transient');
    expect(classifyUploadAccountError(new WordpressError('timeout', 'timed out')).errorCode).toBe('transient');
    expect(
      classifyUploadAccountError(new WordpressError('timeout', 'wordpress did not answer', { ambiguous: true })).errorCode,
    ).toBe('publish_unknown');
  });

  it('carries WordPress remote detail and Retry-After into the account failure, scrubbable later', () => {
    expect(
      classifyUploadAccountError(
        new WordpressError('rate_limited', 'WordPress is rate limiting requests.', {
          statusCode: 429,
          retryAfterSeconds: 120.2,
          providerCode: 'rest_rate_limited',
          detail: 'Too many requests from this site',
        }),
      ),
    ).toEqual({
      error: 'WordPress is rate limiting requests.',
      errorCode: 'upload_limit',
      detail: 'Too many requests from this site',
      retryAfterSeconds: 121,
    });
    expect(accountFailure('site:1', new WordpressError('media_rejected', 'too big', { detail: 'Body' }))).toEqual({
      accountId: 'site:1',
      success: false,
      error: 'too big',
      errorCode: 'content_rejected',
      detail: 'Body',
    });
  });

  it('treats a network error or unknown throw as transient', () => {
    expect(classifyUploadAccountError(new TypeError('fetch failed'))).toEqual({ error: 'fetch failed', errorCode: 'transient' });
    expect(classifyUploadAccountError('account disconnected').errorCode).toBe('transient');
    expect(classifyUploadAccountError(42)).toEqual({ error: 'Unknown error', errorCode: 'transient' });
  });

  it('lets the handler pass the code it already knows', () => {
    expect(accountFailure('b1', 'Bluesky credential not found', 'token_missing')).toEqual({
      accountId: 'b1',
      success: false,
      error: 'Bluesky credential not found',
      errorCode: 'token_missing',
    });
    expect(accountFailure('', 'Caption is required', 'publish_rejected').errorCode).toBe('content_rejected');
    expect(accountFailure('', 'bad media', 'publish_rejected').errorCode).toBe('publish_rejected');
  });

  it('carries the provider error detail and Retry-After exactly as thrown', () => {
    expect(
      providerAccountFailure(
        'blog-1',
        new TumblrError('rate_limited', 'Tumblr rate limit reached', 429, { retryAfterSeconds: 0, detail: ' slow down ' }),
        TumblrError,
      ),
    ).toEqual({
      accountId: 'blog-1',
      success: false,
      error: 'Tumblr rate limit reached',
      errorCode: 'upload_limit',
      detail: ' slow down ',
      retryAfterSeconds: 0,
    });
    expect(
      providerAccountFailure('blog-1', new TumblrError('content_rejected', 'bad media', 422, { detail: '' }), TumblrError),
    ).toEqual({
      accountId: 'blog-1',
      success: false,
      error: 'bad media',
      errorCode: 'content_rejected',
    });
  });

  it('drops detail and Retry-After from errors that are not the provider error', () => {
    const foreign = Object.assign(new Error('fetch failed'), { detail: 'upstream body', retryAfterSeconds: 30 });
    expect(providerAccountFailure('blog-1', foreign, TumblrError)).toEqual({
      accountId: 'blog-1',
      success: false,
      error: 'fetch failed',
      errorCode: 'transient',
    });
  });
});
