import { beforeEach, describe, expect, it, vi } from 'vitest';

const markAccountNeedsReconnect = vi.hoisted(() => vi.fn(() => Promise.resolve()));

vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/owner-alert-mail', () => ({ notifyAccountBreak: vi.fn(() => Promise.resolve()) }));
vi.mock('@/lib/account-break-reason', () => ({ recordAccountBreakReason: vi.fn(() => Promise.resolve()) }));
vi.mock('@/lib/account-needs-reconnect', () => ({ markAccountNeedsReconnect }));
const afterTasks = vi.hoisted(() => ({ inRequest: false, tasks: [] as Array<() => unknown> }));
vi.mock('next/server', () => ({
  after: (task: () => unknown) => {
    if (!afterTasks.inRequest) throw new Error('`after` was called outside a request scope.');
    afterTasks.tasks.push(task);
  },
}));

import { trackApiEvent } from '@/lib/analytics';
import { FacebookError, InstagramApiError, ThreadsError } from '@/lib/errors';
import { recordAccountBreakReason } from '@/lib/account-break-reason';
import { logger } from '@/lib/logger';
import { notifyAccountBreak } from '@/lib/owner-alert-mail';
import {
  httpStatusOf,
  isUnauthorizedError,
  PUBLISH_ACCOUNT_UNAUTHORIZED_EVENT,
  rememberDeadCredential,
  reportAccountUnauthorized,
} from '../account-unauthorized';

beforeEach(() => {
  vi.mocked(trackApiEvent).mockClear();
  vi.mocked(logger.error).mockClear();
  vi.mocked(notifyAccountBreak).mockClear();
  markAccountNeedsReconnect.mockClear();
  afterTasks.inRequest = false;
  afterTasks.tasks.length = 0;
});

describe('httpStatusOf', () => {
  it('reads an axios-style response.status', () => {
    expect(httpStatusOf({ response: { status: 403 } })).toBe(403);
  });

  it('reads a Google/gaxios numeric code', () => {
    expect(httpStatusOf({ code: 401 })).toBe(401);
  });

  it('reads a top-level status', () => {
    expect(httpStatusOf({ status: 502 })).toBe(502);
  });

  it('reads a statusCode (InstagramApiError)', () => {
    expect(httpStatusOf({ statusCode: 401 })).toBe(401);
  });

  it('reads the HTTP status, never the Meta provider code, on a 190 error', () => {
    expect(httpStatusOf(new InstagramApiError('Error validating access token', 400, undefined, 190))).toBe(400);
    expect(httpStatusOf(new FacebookError('Error validating access token', 400, 190))).toBe(400);
    expect(httpStatusOf(new ThreadsError('Error validating access token', 400, 190))).toBe(400);
  });

  it('ignores non-numeric codes and non-objects', () => {
    expect(httpStatusOf({ code: 'ECONNRESET' })).toBeUndefined();
    expect(httpStatusOf('Unauthorized')).toBeUndefined();
    expect(httpStatusOf(null)).toBeUndefined();
  });
});

describe('isUnauthorizedError', () => {
  it('is true for a 401 status in any shape', () => {
    expect(isUnauthorizedError({ response: { status: 401 } })).toBe(true);
    expect(isUnauthorizedError({ code: 401 })).toBe(true);
  });

  it('is true for a dead Google refresh grant', () => {
    expect(isUnauthorizedError({ name: 'AuthError', authType: 'dead_grant' })).toBe(true);
    expect(isUnauthorizedError({ response: { status: 400, data: { error: 'invalid_grant' } } })).toBe(true);
    expect(isUnauthorizedError({ name: 'AuthError', authType: 'invalid_token' })).toBe(false);
  });

  it('is true for the bare Unauthorized message Google returns', () => {
    expect(isUnauthorizedError(new Error('Unauthorized'))).toBe(true);
  });

  it('is true for a dead Bluesky credential (invalid_credentials, no numeric status)', () => {
    expect(isUnauthorizedError({ name: 'BlueskyError', code: 'invalid_credentials' })).toBe(true);
  });

  it('is false for other Bluesky failures', () => {
    expect(isUnauthorizedError({ name: 'BlueskyError', code: 'upload_failed' })).toBe(false);
    expect(isUnauthorizedError({ name: 'BlueskyError', code: 'rate_limited' })).toBe(false);
  });

  it('is true for a Bluesky upstream 401 carried on the status property', () => {
    expect(isUnauthorizedError({ name: 'BlueskyError', code: 'upload_failed', status: 401 })).toBe(true);
    expect(isUnauthorizedError({ name: 'BlueskyError', code: 'post_failed', status: 400 })).toBe(false);
  });

  it('is true for a dead Ghost Admin API key and false for other Ghost failures', () => {
    expect(isUnauthorizedError({ name: 'GhostError', code: 'unauthorized' })).toBe(true);
    expect(isUnauthorizedError({ name: 'GhostError', code: 'invalid_key' })).toBe(true);
    expect(isUnauthorizedError({ name: 'GhostError', code: 'forbidden' })).toBe(false);
    expect(isUnauthorizedError({ name: 'GhostError', code: 'not_found' })).toBe(false);
  });

  it('is true for a dead Meta token (HTTP 400 + OAuthException code 190, never a 401)', () => {
    const message =
      'Error validating access token: The session has been invalidated because the user changed their password.';
    expect(isUnauthorizedError(new InstagramApiError(message, 400, undefined, 190))).toBe(true);
    expect(isUnauthorizedError(new FacebookError(message, 400, 190))).toBe(true);
    expect(isUnauthorizedError(new ThreadsError(message, 400, 190))).toBe(true);
  });

  it('is false for other Meta provider codes', () => {
    expect(isUnauthorizedError(new InstagramApiError('bad request', 400, undefined, 100))).toBe(false);
    expect(isUnauthorizedError(new FacebookError('bad request', 400, 191))).toBe(false);
    expect(isUnauthorizedError(new ThreadsError('bad request', 400, 200))).toBe(false);
  });

  it('is false for a Meta 400 without a provider code', () => {
    expect(isUnauthorizedError(new InstagramApiError('Media ID not found', 400))).toBe(false);
    expect(isUnauthorizedError(new FacebookError('no permission', 403))).toBe(false);
  });

  it('is false for other failures', () => {
    expect(isUnauthorizedError(new Error('socket hang up'))).toBe(false);
    expect(isUnauthorizedError({ response: { status: 500 } })).toBe(false);
    expect(isUnauthorizedError(new Error('Unauthorized scope for this app'))).toBe(false);
  });
});

describe('reportAccountUnauthorized', () => {
  it('emits publish_account_unauthorized with ids only for a 401', () => {
    const error = new Error('Unauthorized');
    reportAccountUnauthorized('youtube', 'UC123', 'user-1', error);
    expect(trackApiEvent).toHaveBeenCalledTimes(1);
    expect(trackApiEvent).toHaveBeenCalledWith(PUBLISH_ACCOUNT_UNAUTHORIZED_EVENT, {
      provider: 'youtube',
      account_id: 'UC123',
      user_id: 'user-1',
      status: 401,
    });
    expect(notifyAccountBreak).toHaveBeenCalledWith({
      userId: 'user-1',
      provider: 'youtube',
      accountId: 'UC123',
      error,
    });
  });

  it('emits publish_account_unauthorized with the HTTP status for a Meta 190 dead token', () => {
    const error = new InstagramApiError('Error validating access token', 400, undefined, 190);
    reportAccountUnauthorized('instagram', 'ig-1', 'user-1', error);
    expect(trackApiEvent).toHaveBeenCalledTimes(1);
    expect(trackApiEvent).toHaveBeenCalledWith(PUBLISH_ACCOUNT_UNAUTHORIZED_EVENT, {
      provider: 'instagram',
      account_id: 'ig-1',
      user_id: 'user-1',
      status: 400,
      provider_code: 190,
    });
    expect(notifyAccountBreak).toHaveBeenCalledWith({
      userId: 'user-1',
      provider: 'instagram',
      accountId: 'ig-1',
      error,
    });
  });

  it('records the Meta provider code and subcode so a dead token is diagnosable', () => {
    const error = new FacebookError('Error validating access token', 400, 190, 463);
    reportAccountUnauthorized('facebook', '111', 'user-1', error);
    expect(trackApiEvent).toHaveBeenCalledWith(PUBLISH_ACCOUNT_UNAUTHORIZED_EVENT, {
      provider: 'facebook',
      account_id: '111',
      user_id: 'user-1',
      status: 400,
      provider_code: 190,
      provider_subcode: 463,
    });
  });

  it('emits nothing for a failure that is not a 401', () => {
    reportAccountUnauthorized('instagram', 'ig-1', 'user-1', { response: { status: 500 } });
    expect(trackApiEvent).not.toHaveBeenCalled();
    expect(notifyAccountBreak).not.toHaveBeenCalled();
  });

  it('emails email_not_verified without the unauthorized PostHog event', () => {
    const error = { name: 'BlueskyError', code: 'email_not_verified' };
    reportAccountUnauthorized('bluesky', 'did:plc:1', 'user-1', error);
    expect(trackApiEvent).not.toHaveBeenCalled();
    expect(notifyAccountBreak).toHaveBeenCalledWith({
      userId: 'user-1',
      provider: 'bluesky',
      accountId: 'did:plc:1',
      error,
    });
  });

  it('inside a request, hands the reconnect mark and the owner mail to after() with their promises', async () => {
    afterTasks.inRequest = true;
    reportAccountUnauthorized('youtube', 'UC123', 'user-1', new Error('Unauthorized'));
    expect(markAccountNeedsReconnect).not.toHaveBeenCalled();
    expect(notifyAccountBreak).not.toHaveBeenCalled();
    expect(afterTasks.tasks).toHaveLength(2);
    const results = afterTasks.tasks.map((task) => task());
    for (const result of results) expect(result).toBeInstanceOf(Promise);
    await Promise.all(results);
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', 'youtube', 'UC123');
    expect(notifyAccountBreak).toHaveBeenCalledTimes(1);
    expect(recordAccountBreakReason).toHaveBeenCalledWith('user-1', 'youtube', 'UC123', new Error('Unauthorized'));
  });

  it('logs when the owner email fails', async () => {
    vi.mocked(notifyAccountBreak).mockRejectedValueOnce('boom');
    reportAccountUnauthorized('youtube', 'UC123', 'user-1', new Error('Unauthorized'));
    await vi.waitFor(() => {
      expect(logger.error).toHaveBeenCalledWith('[ACCOUNT] Owner alert failed', expect.any(Error));
    });
  });

  it('marks the account once for a dead login and not for a transient failure', () => {
    reportAccountUnauthorized('youtube', 'UC123', 'user-1', new Error('Unauthorized'));
    reportAccountUnauthorized('instagram', 'ig-1', 'user-1', new InstagramApiError('Error validating access token', 400, undefined, 190));
    reportAccountUnauthorized('bluesky', 'did:plc:1', 'user-1', { name: 'BlueskyError', code: 'invalid_credentials' });
    reportAccountUnauthorized('youtube', 'UC123', 'user-1', { name: 'TokenDecryptError', message: 'Failed to decrypt stored tokens' });
    expect(markAccountNeedsReconnect).toHaveBeenCalledTimes(4);
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', 'youtube', 'UC123');
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', 'instagram', 'ig-1');
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', 'bluesky', 'did:plc:1');

    markAccountNeedsReconnect.mockClear();
    reportAccountUnauthorized('instagram', 'ig-1', 'user-1', { response: { status: 500 } });
    reportAccountUnauthorized('bluesky', 'did:plc:1', 'user-1', { name: 'BlueskyError', code: 'email_not_verified' });
    expect(markAccountNeedsReconnect).not.toHaveBeenCalled();
  });

  it('marks insufficient scopes for reconnect and mails a suspension without marking it', () => {
    reportAccountUnauthorized('youtube', 'UC123', 'user-1', new Error('Request had insufficient authentication scopes.'));
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', 'youtube', 'UC123');
    expect(notifyAccountBreak).toHaveBeenCalledTimes(1);

    markAccountNeedsReconnect.mockClear();
    vi.mocked(notifyAccountBreak).mockClear();
    const suspended = new Error('The YouTube account of the authenticated user is suspended.');
    reportAccountUnauthorized('youtube', 'UC123', 'user-1', suspended);
    expect(markAccountNeedsReconnect).not.toHaveBeenCalled();
    expect(notifyAccountBreak).toHaveBeenCalledWith({
      userId: 'user-1',
      provider: 'youtube',
      accountId: 'UC123',
      error: suspended,
    });
  });

  it('marks a locally missing or expired credential that never reached the provider', () => {
    rememberDeadCredential('bluesky', 'did:plc:1', 'user-1');
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', 'bluesky', 'did:plc:1');
  });

  it('marks a Ghost site with a broken URL or API path for reconnect and mails the owner without the unauthorized event', () => {
    for (const code of ['not_found', 'invalid_url', 'url_not_allowed', 'invalid_response'] as const) {
      markAccountNeedsReconnect.mockClear();
      vi.mocked(notifyAccountBreak).mockClear();
      const error = { name: 'GhostError', code, message: 'Ghost failed at https://blog.example.com/ghost' };
      reportAccountUnauthorized('ghost', 'https://blog.example.com/ghost', 'user-1', error);
      expect(trackApiEvent).not.toHaveBeenCalled();
      expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', 'ghost', 'https://blog.example.com/ghost');
      expect(notifyAccountBreak).toHaveBeenCalledWith({
        userId: 'user-1',
        provider: 'ghost',
        accountId: 'https://blog.example.com/ghost',
        error,
      });
    }
  });

  it('emits the unauthorized event and marks Ghost reconnect only for an unauthorized key', () => {
    reportAccountUnauthorized('ghost', 'https://blog.example.com/ghost', 'user-1', {
      name: 'GhostError',
      code: 'unauthorized',
    });
    expect(trackApiEvent).toHaveBeenCalledWith(PUBLISH_ACCOUNT_UNAUTHORIZED_EVENT, {
      provider: 'ghost',
      account_id: 'https://blog.example.com/ghost',
      user_id: 'user-1',
      status: 401,
    });
    expect(markAccountNeedsReconnect).toHaveBeenCalledWith('user-1', 'ghost', 'https://blog.example.com/ghost');
  });

  it('does not mark a Ghost account for a transient failure', () => {
    reportAccountUnauthorized('ghost', 'https://blog.example.com/ghost', 'user-1', {
      name: 'GhostError',
      code: 'transient',
    });
    expect(markAccountNeedsReconnect).not.toHaveBeenCalled();
    expect(notifyAccountBreak).not.toHaveBeenCalled();
  });
});
