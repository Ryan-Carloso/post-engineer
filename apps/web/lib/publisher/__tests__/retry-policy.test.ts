import { describe, expect, it } from 'vitest';
import { MAX_PUBLISH_ATTEMPTS, RC_QUOTA_MAX_WAIT_SECONDS, RC_QUOTA_RETRY_DELAY_SECONDS, UPLOAD_LIMIT_RETRY_DELAY_SECONDS } from '@/lib/publisher/constants';
import { decidePublishRetry, failureDisposition } from '@/lib/publisher/retry-policy';

describe('decidePublishRetry', () => {
  it('retries a transient failure on the short backoff and stops at the attempt cap', () => {
    expect(decidePublishRetry('transient', 1)).toEqual({
      action: 'backoff',
      delaySeconds: 30,
      code: 'transient',
      requiresUser: false,
      exhausted: false,
    });
    expect(decidePublishRetry('transient', 2)).toMatchObject({ action: 'backoff', delaySeconds: 120 });
    expect(decidePublishRetry('transient', MAX_PUBLISH_ATTEMPTS)).toEqual({
      action: 'fail',
      delaySeconds: null,
      code: 'retries_exhausted',
      requiresUser: true,
      exhausted: true,
    });
  });

  it('reschedules an upload limit hours later and keeps that code once the attempts are spent', () => {
    expect(decidePublishRetry('upload_limit', 1)).toEqual({
      action: 'later',
      delaySeconds: UPLOAD_LIMIT_RETRY_DELAY_SECONDS[0],
      code: 'upload_limit',
      requiresUser: false,
      exhausted: false,
    });
    expect(decidePublishRetry('upload_limit', 2).delaySeconds).toBe(19 * 60 * 60);
    expect(UPLOAD_LIMIT_RETRY_DELAY_SECONDS[0]).toBe(6 * 60 * 60);
    expect(UPLOAD_LIMIT_RETRY_DELAY_SECONDS[0] + UPLOAD_LIMIT_RETRY_DELAY_SECONDS[1]).toBe(25 * 60 * 60);
    expect(decidePublishRetry('upload_limit', MAX_PUBLISH_ATTEMPTS)).toEqual({
      action: 'fail',
      delaySeconds: null,
      code: 'upload_limit',
      requiresUser: true,
      exhausted: true,
    });
  });

  it('waits for the provider Retry-After on an upload limit when it is later than the scheduled delay', () => {
    expect(decidePublishRetry('upload_limit', 1, 90_000)).toMatchObject({
      action: 'later',
      delaySeconds: 90_000,
      code: 'upload_limit',
    });
    expect(decidePublishRetry('upload_limit', 1, 200_000).delaySeconds).toBe(25 * 60 * 60);
    expect(decidePublishRetry('upload_limit', 1, 30_000).delaySeconds).toBe(30_000);
    expect(decidePublishRetry('upload_limit', 1, 60).delaySeconds).toBe(UPLOAD_LIMIT_RETRY_DELAY_SECONDS[0]);
    expect(decidePublishRetry('upload_limit', 1, UPLOAD_LIMIT_RETRY_DELAY_SECONDS[0] + 0.5).delaySeconds).toBe(
      UPLOAD_LIMIT_RETRY_DELAY_SECONDS[0] + 1,
    );
    for (const invalid of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(decidePublishRetry('upload_limit', 1, invalid).delaySeconds).toBe(UPLOAD_LIMIT_RETRY_DELAY_SECONDS[0]);
    }
    expect(decidePublishRetry('upload_limit', MAX_PUBLISH_ATTEMPTS, 90_000).action).toBe('fail');
  });

  it('honors a positive Retry-After and still stops at the attempt cap', () => {
    expect(decidePublishRetry('transient', 1, 90)).toEqual({
      action: 'backoff',
      delaySeconds: 90,
      code: 'transient',
      requiresUser: false,
      exhausted: false,
    });
    expect(decidePublishRetry('upload_limit', 1, 300)).toEqual({
      action: 'later',
      delaySeconds: UPLOAD_LIMIT_RETRY_DELAY_SECONDS[0],
      code: 'upload_limit',
      requiresUser: false,
      exhausted: false,
    });
    for (const retryAfterSeconds of [0, -10, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(decidePublishRetry('transient', 1, retryAfterSeconds).delaySeconds).toBe(30);
    }
    expect(decidePublishRetry('transient', MAX_PUBLISH_ATTEMPTS, 90)).toEqual({
      action: 'fail',
      delaySeconds: null,
      code: 'retries_exhausted',
      requiresUser: true,
      exhausted: true,
    });
  });

  it('clamps a provider Retry-After to the cap and ignores a negative one', () => {
    expect(decidePublishRetry('transient', 1, 365 * 24 * 60 * 60)).toMatchObject({
      action: 'backoff',
      delaySeconds: 25 * 60 * 60,
    });
    expect(decidePublishRetry('transient', 1, 3600)).toMatchObject({ delaySeconds: 3600 });
    expect(decidePublishRetry('transient', 1, -5)).toMatchObject({ delaySeconds: 30 });
  });

  it('does not retry auth failures or permanent content rejections', () => {
    for (const code of [
      'token_expired',
      'token_missing',
      'disconnected',
      'email_not_verified',
      'publish_unknown',
      'account_suspended',
      'insufficient_scopes',
      'permission_denied',
    ]) {
      expect(decidePublishRetry(code, 1)).toMatchObject({ action: 'fail', requiresUser: true, exhausted: false, code });
    }
    expect(decidePublishRetry('content_rejected', 1)).toEqual({
      action: 'fail',
      delaySeconds: null,
      code: 'content_rejected',
      requiresUser: true,
      exhausted: false,
    });
  });

  it('treats provider_app_trial as a user-action failure that does not retry', () => {
    expect(failureDisposition('provider_app_trial')).toEqual({ code: 'provider_app_trial', requiresUser: true, retry: 'none' });
  });

  it('treats provider_unavailable as a user-action failure that does not retry', () => {
    expect(failureDisposition('provider_unavailable')).toEqual({
      code: 'provider_unavailable',
      requiresUser: true,
      retry: 'none',
    });
    expect(decidePublishRetry('provider_unavailable', 1)).toMatchObject({
      action: 'fail',
      delaySeconds: null,
      code: 'provider_unavailable',
      requiresUser: true,
      exhausted: false,
    });
  });

  it('treats an unavailable Mastodon endpoint as a terminal failure that needs the user', () => {
    expect(failureDisposition('endpoint_unavailable')).toEqual({
      code: 'endpoint_unavailable',
      requiresUser: true,
      retry: 'none',
    });
    expect(decidePublishRetry('endpoint_unavailable', 1)).toEqual({
      action: 'fail',
      delaySeconds: null,
      code: 'endpoint_unavailable',
      requiresUser: true,
      exhausted: false,
    });
  });

  it('honors a longer Retry-After on a retryable failure and never shortens the computed delay', () => {
    expect(decidePublishRetry('upload_limit', 1, 8 * 60 * 60)).toMatchObject({
      action: 'later',
      delaySeconds: 8 * 60 * 60,
      code: 'upload_limit',
    });
    expect(decidePublishRetry('upload_limit', 1, 60).delaySeconds).toBe(UPLOAD_LIMIT_RETRY_DELAY_SECONDS[0]);
    expect(decidePublishRetry('transient', 1, 90)).toMatchObject({
      action: 'backoff',
      delaySeconds: 90,
      code: 'transient',
    });
    expect(decidePublishRetry('transient', 1, 5).delaySeconds).toBe(30);
  });

  it('waits for the Retry-After delay on an upload limit, capped and never less than the scheduled backoff', () => {
    expect(decidePublishRetry('upload_limit', 1, 25 * 60 * 60)).toMatchObject({
      action: 'later',
      delaySeconds: 25 * 60 * 60,
      code: 'upload_limit',
    });
    expect(decidePublishRetry('upload_limit', 2, 30000)).toMatchObject({
      action: 'later',
      delaySeconds: 19 * 60 * 60,
    });
    expect(decidePublishRetry('upload_limit', 3, 30000)).toMatchObject({
      action: 'fail',
      code: 'upload_limit',
      exhausted: true,
    });
    expect(decidePublishRetry('transient', 1, 30000)).toMatchObject({
      action: 'backoff',
      delaySeconds: 30000,
      code: 'transient',
    });
  });

  it('parks an RC quota failure for a day and never exhausts it by attempts', () => {
    expect(failureDisposition('rc_quota')).toEqual({ code: 'rc_quota', requiresUser: false, retry: 'later' });
    for (const attempts of [1, MAX_PUBLISH_ATTEMPTS, 99]) {
      expect(decidePublishRetry('rc_quota', attempts)).toEqual({
        action: 'later',
        delaySeconds: RC_QUOTA_RETRY_DELAY_SECONDS,
        code: 'rc_quota',
        requiresUser: false,
        exhausted: false,
      });
    }
    expect(RC_QUOTA_RETRY_DELAY_SECONDS).toBe(24 * 60 * 60);
  });

  it('fails an RC quota failure once the wait since the first RC failure reaches the bound', () => {
    const first = new Date('2026-11-27T12:00:00.000Z');
    const quota = { rcQuotaFirstFailedAt: first.toISOString() };
    const beforeBound = new Date(first.getTime() + (RC_QUOTA_MAX_WAIT_SECONDS - 3600) * 1000);
    expect(decidePublishRetry('rc_quota', 1, undefined, { now: beforeBound, ...quota })).toEqual({
      action: 'later',
      delaySeconds: RC_QUOTA_RETRY_DELAY_SECONDS,
      code: 'rc_quota',
      requiresUser: false,
      exhausted: false,
    });
    const atBound = new Date(first.getTime() + RC_QUOTA_MAX_WAIT_SECONDS * 1000);
    expect(decidePublishRetry('rc_quota', 1, undefined, { now: atBound, ...quota })).toEqual({
      action: 'fail',
      delaySeconds: null,
      code: 'rc_quota',
      requiresUser: true,
      exhausted: true,
    });
    const pastBound = new Date(atBound.getTime() + 24 * 60 * 60 * 1000);
    expect(decidePublishRetry('rc_quota', 99, undefined, { now: pastBound, ...quota }).action).toBe('fail');
    expect(RC_QUOTA_MAX_WAIT_SECONDS).toBe(7 * 24 * 60 * 60);
  });

  it('parks an RC quota failure when there is no usable first-failure date yet', () => {
    const now = new Date('2026-11-27T12:00:00.000Z');
    for (const rcQuotaFirstFailedAt of [null, 'not-a-date', '']) {
      expect(decidePublishRetry('rc_quota', 1, undefined, { now, rcQuotaFirstFailedAt })).toMatchObject({
        action: 'later',
        code: 'rc_quota',
        requiresUser: false,
      });
    }
    expect(decidePublishRetry('rc_quota', 1, undefined, { rcQuotaFirstFailedAt: '2020-01-01T00:00:00.000Z' })).toMatchObject({
      action: 'later',
    });
  });

  it('does not retry an unknown rejection, and still treats a missing code as transient', () => {
    expect(decidePublishRetry('publish_rejected', 1)).toMatchObject({
      action: 'fail',
      code: 'publish_rejected',
      requiresUser: false,
    });
    expect(failureDisposition(null)).toEqual({ code: 'transient', requiresUser: false, retry: 'backoff' });
    expect(failureDisposition('something_new').retry).toBe('backoff');
    expect(decidePublishRetry('publish_in_progress', 1).action).toBe('fail');
  });
});
