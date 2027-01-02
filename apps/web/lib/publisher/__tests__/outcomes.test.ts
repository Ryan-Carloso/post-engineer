import { describe, expect, it } from 'vitest';
import { ATTEMPT_LEASE_SECONDS, WAKEUP_ATTEMPT_LEASE_SECONDS } from '@/lib/publisher/constants';
import {
  blankOutcome,
  classifyFailure,
  exhaustOutcome,
  failOutcome,
  hasLiveOutcome,
  failPendingOutcomes,
  continueOutcome,
  inProgressWait,
  indexOutcomes,
  isDue,
  isTerminal,
  leaseIso,
  nextDelaySeconds,
  outcomeKey,
  priorAttempts,
  processingOutcome,
  publishOutcome,
  rcQuotaJitterSeconds,
  uploadPendingOutcome,
  upsertOutcome,
  userNotice,
} from '@/lib/publisher/outcomes';
import { NOW } from './helpers';
import { dispatchAtOf } from './migration-131-dispatch-at';

function outcome(overrides = {}) {
  return { ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1), ...overrides };
}

describe('nextDelaySeconds and leaseIso', () => {
  it('backs off 30 s then 2 min and never schedules a third delay', () => {
    expect(nextDelaySeconds(1)).toBe(30);
    expect(nextDelaySeconds(2)).toBe(120);
    expect(nextDelaySeconds(3)).toBeNull();
    expect(nextDelaySeconds(9)).toBeNull();
    expect(nextDelaySeconds(0)).toBe(30);
  });

  it('parks the attempt lease it is given, not a fixed one', () => {
    expect(leaseIso(NOW, ATTEMPT_LEASE_SECONDS)).toBe('2026-11-27T12:30:00.000Z');
    expect(leaseIso(NOW, WAKEUP_ATTEMPT_LEASE_SECONDS)).toBe('2026-11-27T12:06:00.000Z');
  });
});

describe('userNotice', () => {
  it('names the provider in every user-fixable notice', () => {
    expect(userNotice('instagram', 'email_not_verified')).toContain('verify the email on Instagram');
    for (const [provider, label] of [
      ['facebook', 'Facebook'],
      ['pinterest', 'Pinterest'],
      ['fanvue', 'Fanvue'],
      ['youtube', 'YouTube'],
    ] as const) {
      expect(userNotice(provider, 'token_expired')).toBe(
        `${label} did not publish because the account needs to be reconnected. This is a problem with your account. Only you can fix it: reconnect ${label}.`,
      );
    }
    for (const code of ['token_missing', 'disconnected']) {
      expect(userNotice('bluesky', code)).toContain('reconnect Bluesky');
    }
  });

  it('warns that an unknown publish may already be live', () => {
    expect(userNotice('youtube', 'publish_unknown')).toContain('Check YouTube before posting it again');
  });

  it('has no user notice for non-user codes', () => {
    expect(userNotice('youtube', 'transient')).toBeNull();
    expect(userNotice('youtube', 'publish_rejected')).toBeNull();
  });
});

describe('classifyFailure', () => {
  it('trusts the code, never the text', () => {
    expect(classifyFailure('token_expired')).toEqual({ code: 'token_expired', requiresUser: true });
    expect(classifyFailure('publish_unknown')).toEqual({ code: 'publish_unknown', requiresUser: true });
    expect(classifyFailure('publish_rejected')).toEqual({ code: 'publish_rejected', requiresUser: false });
    expect(classifyFailure('upload_limit')).toEqual({ code: 'upload_limit', requiresUser: false });
    expect(classifyFailure('content_rejected')).toEqual({ code: 'content_rejected', requiresUser: true });
    expect(classifyFailure('publish_in_progress')).toEqual({ code: 'publish_in_progress', requiresUser: false });
    expect(classifyFailure(' transient ')).toEqual({ code: 'transient', requiresUser: false });
  });

  it('treats a missing or unknown code as transient', () => {
    expect(classifyFailure(null)).toEqual({ code: 'transient', requiresUser: false });
    expect(classifyFailure('something_new')).toEqual({ code: 'transient', requiresUser: false });
  });
});

describe('failOutcome', () => {
  it('a transient failure under the cap waits with the backoff', () => {
    const item = outcome({ attempts: 1 });
    failOutcome(item, 'upstream 503', 'transient', NOW);
    expect(item).toMatchObject({ status: 'retrying', code: 'transient', requiresUser: false, notice: null });
    expect(item.retryAt).toBe('2026-11-27T12:00:30.000Z');
  });

  it('caps an absurd provider Retry-After at one day', () => {
    const item = outcome({ attempts: 1 });
    failOutcome(item, 'rate limited', 'transient', NOW, null, 30 * 24 * 60 * 60);
    expect(item).toMatchObject({ status: 'retrying', code: 'transient', requiresUser: false, notice: null });
    expect(item.retryAt).toBe('2026-11-28T13:00:00.000Z');
  });

  it('a transient failure at the cap is exhausted with the attempt count in the notice', () => {
    const item = outcome({ attempts: 3 });
    failOutcome(item, 'upstream 503', 'transient', NOW);
    expect(item).toMatchObject({ status: 'failed', code: 'retries_exhausted', requiresUser: true, retryAt: null });
    expect(item.notice).toBe('YouTube did not publish after 3 attempts.');
  });

  it('keeps the provider detail when retries are exhausted', () => {
    const item = outcome({ attempts: 3 });
    failOutcome(item, 'Bluesky video processing failed', 'transient', NOW, 'EncodingFailed: bad codec');
    expect(item).toMatchObject({
      status: 'failed',
      code: 'retries_exhausted',
      requiresUser: true,
      detail: 'EncodingFailed: bad codec',
    });
  });

  it('uses a positive Retry-After for the retry time and ignores unusable values', () => {
    const limited = outcome({ attempts: 1 });
    failOutcome(limited, 'slow down', 'upload_limit', NOW, null, 25200);
    expect(limited).toMatchObject({ status: 'retrying', code: 'upload_limit', notice: null });
    expect(limited.retryAt).toBe('2026-11-27T19:00:00.000Z');

    const invalid = outcome({ attempts: 1 });
    failOutcome(invalid, 'busy', 'transient', NOW, null, 0);
    expect(invalid.retryAt).toBe('2026-11-27T12:00:30.000Z');

    const spent = outcome({ attempts: 3 });
    failOutcome(spent, 'slow down', 'upload_limit', NOW, null, 180);
    expect(spent).toMatchObject({ status: 'failed', code: 'upload_limit', requiresUser: true, retryAt: null });
  });

  it('a user code fails at once with the user notice', () => {
    const item = outcome({ attempts: 1 });
    failOutcome(item, 'token revoked', 'token_expired', NOW);
    expect(item).toMatchObject({ status: 'failed', code: 'token_expired', requiresUser: true, retryAt: null });
    expect(item.notice).toContain('reconnect YouTube');
  });

  it('a rejection fails at once without a user sentence', () => {
    const item = outcome({ attempts: 1 });
    failOutcome(item, 'bad media', 'publish_rejected', NOW);
    expect(item).toMatchObject({ status: 'failed', code: 'publish_rejected', requiresUser: false });
    expect(item.notice).toBe('YouTube did not publish.');
  });

  it('an upload limit waits hours and keeps its code when the attempts run out', () => {
    const waiting = outcome({ attempts: 1 });
    failOutcome(waiting, 'uploadLimitExceeded', 'upload_limit', NOW);
    expect(waiting).toMatchObject({ status: 'retrying', code: 'upload_limit', requiresUser: false, notice: null });
    expect(waiting.retryAt).toBe('2026-11-27T18:00:00.000Z');

    const spent = outcome({ attempts: 3 });
    failOutcome(spent, 'uploadLimitExceeded', 'upload_limit', NOW);
    expect(spent).toMatchObject({ status: 'failed', code: 'upload_limit', requiresUser: true, retryAt: null });
    expect(spent.notice).toContain('upload or rate limit');
    expect(spent.notice).toContain('Automatic retries are finished');
    expect(waiting.notice).toBeNull();
    expect(spent.error).toBe('uploadLimitExceeded');
  });

  it('parks an RC quota failure for about a day without consuming an attempt', () => {
    const item = outcome({ provider: '3speak', accountId: 'projeto-europa', attempts: 3 });
    failOutcome(item, 'Hive RC mana is insufficient for this post.', 'rc_quota', NOW, 'has_mana: needs more RC');
    expect(item).toMatchObject({
      status: 'retrying',
      code: 'rc_quota',
      requiresUser: false,
      notice: null,
      attempts: 2,
      error: 'Hive RC mana is insufficient for this post.',
      detail: 'has_mana: needs more RC',
    });
    const waitMs = Date.parse(item.retryAt ?? '') - NOW.getTime();
    expect(waitMs).toBeGreaterThanOrEqual(24 * 60 * 60 * 1000);
    expect(waitMs).toBeLessThanOrEqual(26 * 60 * 60 * 1000);
    expect(item.nextEventAt).toBe(item.retryAt);
    expect(item.rcQuotaFirstFailedAt).toBe(NOW.toISOString());
    expect(isDue(item, NOW)).toBe(false);
    const again = outcome({ provider: '3speak', accountId: 'projeto-europa', attempts: 3 });
    failOutcome(again, 'Hive RC mana is insufficient for this post.', 'rc_quota', NOW);
    expect(again.retryAt).toBe(item.retryAt);
    expect(rcQuotaJitterSeconds('projeto-europa', 'clip.mp4')).toBe(rcQuotaJitterSeconds('projeto-europa', 'clip.mp4'));
    expect(rcQuotaJitterSeconds('projeto-europa', 'clip.mp4')).toBeGreaterThanOrEqual(0);
    expect(rcQuotaJitterSeconds('projeto-europa', 'clip.mp4')).toBeLessThanOrEqual(2 * 60 * 60);
    exhaustOutcome(item);
    expect(item).toMatchObject({ status: 'failed', code: 'rc_quota', requiresUser: true, retryAt: null });
    expect(item.notice).toContain('Automatic retries are finished');
    expect(item).not.toHaveProperty('rcQuotaFirstFailedAt');
    expect(item).not.toHaveProperty('nextEventAt');
    expect(classifyFailure('rc_quota')).toEqual({ code: 'rc_quota', requiresUser: false });
  });

  it('keeps parking an RC quota failure before the bound and fails it terminally after', () => {
    const waiting = outcome({
      provider: '3speak',
      accountId: 'projeto-europa',
      attempts: 3,
      rcQuotaFirstFailedAt: new Date(NOW.getTime() - 6 * 24 * 60 * 60 * 1000).toISOString(),
    });
    failOutcome(waiting, 'Hive RC mana is insufficient for this post.', 'rc_quota', NOW, 'has_mana: needs more RC');
    expect(waiting).toMatchObject({
      status: 'retrying',
      code: 'rc_quota',
      requiresUser: false,
      notice: null,
      attempts: 2,
      rcQuotaFirstFailedAt: new Date(NOW.getTime() - 6 * 24 * 60 * 60 * 1000).toISOString(),
    });

    const spent = outcome({
      provider: '3speak',
      accountId: 'projeto-europa',
      attempts: 3,
      rcQuotaFirstFailedAt: new Date(NOW.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString(),
    });
    failOutcome(spent, 'Hive RC mana is insufficient for this post.', 'rc_quota', NOW, 'has_mana: needs more RC');
    expect(spent).toMatchObject({
      status: 'failed',
      code: 'rc_quota',
      requiresUser: true,
      retryAt: null,
      detail: 'has_mana: needs more RC',
    });
    expect(spent.notice).toContain('does not have enough RC mana');
    expect(spent.notice).toContain('Automatic retries are finished');
    expect(spent.notice).toContain('power up HIVE');
    expect(spent.notice).not.toContain('will resume automatically');
    expect(spent).not.toHaveProperty('rcQuotaFirstFailedAt');
    expect(spent).not.toHaveProperty('nextEventAt');
    expect(spent).not.toHaveProperty('pendingRemote');
    expect(isTerminal(spent)).toBe(true);
  });

  it('restarts the RC quota bound when a later failure is not RC quota', () => {
    const item = outcome({
      provider: '3speak',
      accountId: 'projeto-europa',
      attempts: 1,
      rcQuotaFirstFailedAt: new Date(NOW.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString(),
    });
    failOutcome(item, 'upstream 503', 'transient', NOW);
    expect(item).toMatchObject({ status: 'retrying', code: 'transient' });
    expect(item).not.toHaveProperty('rcQuotaFirstFailedAt');
    failOutcome(item, 'Hive RC mana is insufficient for this post.', 'rc_quota', NOW);
    expect(item).toMatchObject({ status: 'retrying', code: 'rc_quota', requiresUser: false });
    expect(item.rcQuotaFirstFailedAt).toBe(NOW.toISOString());
  });

  it('stores and honors a provider Retry-After on an upload limit wait', () => {
    const item = outcome({ attempts: 1 });
    failOutcome(item, 'rate limited', 'upload_limit', NOW, null, 90_000);
    const expected = new Date(NOW.getTime() + 90_000 * 1000).toISOString();
    expect(item).toMatchObject({
      status: 'retrying',
      code: 'upload_limit',
      retryAfterSeconds: 90_000,
      retryAt: expected,
      nextEventAt: expected,
    });
  });

  it('drops an invalid Retry-After and clears it on publish, exhaust, terminal failure and pending failure', () => {
    const invalid = outcome({ attempts: 1, retryAfterSeconds: 60 });
    failOutcome(invalid, 'rate limited', 'upload_limit', NOW, null, -5);
    expect(invalid).not.toHaveProperty('retryAfterSeconds');
    expect(invalid.retryAt).toBe('2026-11-27T18:00:00.000Z');

    const nan = outcome({ attempts: 1, retryAfterSeconds: 60 });
    failOutcome(nan, 'rate limited', 'upload_limit', NOW, null, Number.NaN);
    expect(nan).not.toHaveProperty('retryAfterSeconds');

    const terminal = outcome({ attempts: 1, retryAfterSeconds: 60 });
    failOutcome(terminal, 'revoked', 'token_expired', NOW);
    expect(terminal).not.toHaveProperty('retryAfterSeconds');

    const exhausted = outcome({ attempts: 3, retryAfterSeconds: 60 });
    failOutcome(exhausted, 'rate limited', 'upload_limit', NOW);
    expect(exhausted).not.toHaveProperty('retryAfterSeconds');

    const published = outcome({ retryAfterSeconds: 60 });
    publishOutcome(published, { videoUrl: 'https://youtube.example/watch?v=1' });
    expect(published).not.toHaveProperty('retryAfterSeconds');

    const exhaustedOutcome = outcome({ retryAfterSeconds: 60 });
    exhaustOutcome(exhaustedOutcome);
    expect(exhaustedOutcome).not.toHaveProperty('retryAfterSeconds');

    const pending = outcome({ retryAfterSeconds: 60 });
    failPendingOutcomes([pending], 'hops spent');
    expect(pending).not.toHaveProperty('retryAfterSeconds');
  });

  it('a content rejection fails at once and asks the user to change the post', () => {
    const item = outcome({ attempts: 1 });
    failOutcome(item, 'title too long', 'content_rejected', NOW);
    expect(item).toMatchObject({ status: 'failed', code: 'content_rejected', requiresUser: true, retryAt: null });
    expect(item.notice).toContain('Only you can fix it');
    expect(item.notice).not.toContain('reconnect');
  });

  it('in progress waits one minute without spending an attempt and records the waited seconds', () => {
    const item = outcome({ attempts: 2 });
    failOutcome(item, 'still publishing', 'publish_in_progress', NOW);
    expect(item).toMatchObject({ status: 'retrying', code: 'publish_in_progress', attempts: 1, inProgressWaitSeconds: 60 });
    expect(item.retryAt).toBe('2026-11-27T12:01:00.000Z');
  });

  it('in progress backs off one minute, two, four, eight and sixteen before it gives up', () => {
    const item = outcome({ attempts: 1 });
    const waits: number[] = [];
    for (let check = 0; check < 5; check += 1) {
      failOutcome(item, 'still publishing', 'publish_in_progress', NOW);
      waits.push((item.inProgressWaitSeconds ?? 0) - waits.reduce((sum, wait) => sum + wait, 0));
    }
    expect(waits).toEqual([60, 120, 240, 480, 960]);
    expect(item.status).toBe('retrying');
    failOutcome(item, 'still publishing', 'publish_in_progress', NOW);
    expect(item.status).toBe('failed');
    expect(item.code).toBe('publish_unknown');
  });

  it('in progress never goes below zero attempts', () => {
    const item = outcome({ attempts: 0 });
    failOutcome(item, 'still publishing', 'publish_in_progress', NOW);
    expect(item.attempts).toBe(0);
  });

  it('in progress at the wait cap fails as an unknown publish that needs the user', () => {
    const item = outcome({ attempts: 1, inProgressWaitSeconds: 1860 });
    failOutcome(item, 'still publishing', 'publish_in_progress', NOW);
    expect(item).toMatchObject({ status: 'failed', code: 'publish_unknown', requiresUser: true, retryAt: null });
    expect(item.notice).toContain('may already have published');
  });

  it('in progress just below the wait cap keeps waiting', () => {
    const item = outcome({ attempts: 1, inProgressWaitSeconds: 900 });
    failOutcome(item, 'still publishing', 'publish_in_progress', NOW);
    expect(item.status).toBe('retrying');
    expect(item.inProgressWaitSeconds).toBe(1860);
    expect(item.retryAt).toBe('2026-11-27T12:16:00.000Z');
  });

  it('inProgressWait walks the ladder and is exhausted past the last rung', () => {
    expect(inProgressWait(0)).toEqual({ delaySeconds: 60, exhausted: false });
    expect(inProgressWait(59)).toEqual({ delaySeconds: 60, exhausted: false });
    expect(inProgressWait(60)).toEqual({ delaySeconds: 120, exhausted: false });
    expect(inProgressWait(1859)).toEqual({ delaySeconds: 960, exhausted: false });
    expect(inProgressWait(1860)).toEqual({ delaySeconds: 0, exhausted: true });
    expect(inProgressWait(9000)).toEqual({ delaySeconds: 0, exhausted: true });
  });

  it('a call cut off by the invocation deadline continues without spending an attempt', () => {
    const item = { ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 2), status: 'retrying' };
    continueOutcome(item, NOW);
    expect(item).toMatchObject({ status: 'retrying', code: 'transient', attempts: 1, retryAt: NOW.toISOString() });
    expect(item.requiresUser).toBe(false);
  });

  it('failing the pending outcomes leaves published, failed and scheduled accounts alone', () => {
    const published = { ...blankOutcome('youtube', 'a', 'v', 1), status: 'published' };
    const failed = { ...blankOutcome('youtube', 'b', 'v', 3), status: 'failed', code: 'publish_rejected' };
    const native = {
      ...blankOutcome('facebook', 'c', 'v', 1),
      status: 'scheduled',
      native: { network: 'facebook' as const, remoteId: 'r', publishAt: NOW.toISOString(), syncedVersion: 1, status: 'scheduled' as const },
    };
    const pendingOutcome = blankOutcome('bluesky', 'd', 'v', 1);
    failPendingOutcomes([published, failed, native, pendingOutcome], 'hops spent');
    expect(published.status).toBe('published');
    expect(failed.code).toBe('publish_rejected');
    expect(native.status).toBe('scheduled');
    expect(pendingOutcome).toMatchObject({
      status: 'failed',
      code: 'retries_exhausted',
      retryAt: null,
      error: 'hops spent',
    });
    expect(pendingOutcome.notice).toContain('did not publish');
  });

  it('failing the pending outcomes keeps a parked quota cause instead of a generic exhaustion', () => {
    const rc = outcome({ provider: '3speak', accountId: 'projeto-europa', attempts: 1 });
    failOutcome(rc, 'Hive RC mana is insufficient for this post.', 'rc_quota', NOW, 'has_mana: needs more RC');
    expect(rc).toMatchObject({ status: 'retrying', code: 'rc_quota' });

    const uploadLimit = outcome({ attempts: 1 });
    failOutcome(uploadLimit, 'rate limited', 'upload_limit', NOW);
    expect(uploadLimit).toMatchObject({ status: 'retrying', code: 'upload_limit' });

    failPendingOutcomes([rc, uploadLimit], 'hops spent');

    expect(rc).toMatchObject({ status: 'failed', code: 'rc_quota', requiresUser: true, retryAt: null, detail: 'has_mana: needs more RC' });
    expect(rc.notice).toContain('does not have enough RC mana');
    expect(rc.notice).toContain('Automatic retries are finished');
    expect(rc).not.toHaveProperty('rcQuotaFirstFailedAt');
    expect(uploadLimit).toMatchObject({ status: 'failed', code: 'upload_limit', requiresUser: true, retryAt: null });
    expect(uploadLimit.notice).toContain('Automatic retries are finished');
  });

  it('scrubs the stored error', () => {
    const item = outcome({ attempts: 1 });
    failOutcome(item, 'failed token=SECRET123', 'transient', NOW);
    expect(item.error).toBe('failed token=[redacted]');
  });

  it('scrubs the provider detail and replaces or clears it on every failure', () => {
    const item = outcome({ attempts: 1 });
    failOutcome(item, 'rate limited', 'upload_limit', NOW, 'HTTP 429 Bearer abc123 token=sekrit', 120);
    expect(item.detail).toBe('HTTP 429 Bearer [redacted] token=[redacted]');
    expect(item.retryAfterSeconds).toBe(120);
    failOutcome(item, 'rate limited', 'upload_limit', NOW, undefined, undefined);
    expect(item).not.toHaveProperty('detail');
    expect(item).not.toHaveProperty('retryAfterSeconds');
    failOutcome(item, 'rate limited', 'upload_limit', NOW, '   ', -1);
    expect(item).not.toHaveProperty('detail');
    expect(item).not.toHaveProperty('retryAfterSeconds');
  });

  it('caps Retry-After at 24h on an upload limit without shortening the scheduled delay', () => {
    const item = outcome({ attempts: 1 });
    failOutcome(item, 'rate limited', 'upload_limit', NOW, undefined, 30 * 60 * 60);
    expect(item.retryAt).toBe('2026-11-28T13:00:00.000Z');
    expect(item.retryAfterSeconds).toBe(30 * 60 * 60);
    const exhausted = outcome({ attempts: 3 });
    failOutcome(exhausted, 'rate limited', 'upload_limit', NOW, undefined, 3600);
    expect(exhausted).toMatchObject({ status: 'failed', code: 'upload_limit' });
    expect(exhausted).not.toHaveProperty('retryAfterSeconds');
  });

  it('endpoint_unavailable is terminal, needs the user and has no user notice', () => {
    const item = outcome({ attempts: 1 });
    failOutcome(item, 'the instance returned HTML', 'endpoint_unavailable', NOW, 'HTTP 200 text/html');
    expect(item).toMatchObject({
      status: 'failed',
      code: 'endpoint_unavailable',
      requiresUser: true,
      retryAt: null,
    });
    expect(item.notice).toContain('did not publish');
    expect(item).not.toHaveProperty('nextEventAt');
    expect(item).not.toHaveProperty('retryAfterSeconds');
    expect(item.detail).toBe('HTTP 200 text/html');
  });

  it('an unknown publish at the wait cap drops the pending remote and Retry-After', () => {
    const item = outcome({
      attempts: 1,
      inProgressWaitSeconds: 1860,
      pendingRemote: { id: 'c1', checks: 1, firstCheckAt: NOW.toISOString() },
      retryAfterSeconds: 60,
    });
    failOutcome(item, 'still publishing', 'publish_in_progress', NOW);
    expect(item).toMatchObject({ status: 'failed', code: 'publish_unknown', requiresUser: true });
    expect(item).not.toHaveProperty('pendingRemote');
    expect(item).not.toHaveProperty('retryAfterSeconds');
  });

  it('publish clears the detail and Retry-After of an earlier failure', () => {
    const item = outcome({ detail: 'old', retryAfterSeconds: 60, rcQuotaFirstFailedAt: NOW.toISOString() });
    publishOutcome(item, { videoUrl: 'https://mastodon.example/@u/1' });
    expect(item).not.toHaveProperty('detail');
    expect(item).not.toHaveProperty('retryAfterSeconds');
    expect(item).not.toHaveProperty('rcQuotaFirstFailedAt');
  });
});

describe('nextEventAt stamping for retry waits', () => {
  it('stamps nextEventAt with the retry time so the dispatch alarm wakes for the retry', () => {
    const limited = outcome({ attempts: 1 });
    failOutcome(limited, 'uploadLimitExceeded', 'upload_limit', NOW);
    expect(limited.retryAt).toBe('2026-11-27T18:00:00.000Z');
    expect(limited.nextEventAt).toBe('2026-11-27T18:00:00.000Z');

    const transient = outcome({ attempts: 1 });
    failOutcome(transient, 'upstream 503', 'transient', NOW);
    expect(transient.nextEventAt).toBe(transient.retryAt);

    const inProgress = outcome({ attempts: 2 });
    failOutcome(inProgress, 'still publishing', 'publish_in_progress', NOW);
    expect(inProgress.nextEventAt).toBe('2026-11-27T12:01:00.000Z');
  });

  it('wakes the dispatch alarm at the upload-limit retry, before a future slot time', () => {
    const item = outcome({ attempts: 1 });
    failOutcome(item, 'uploadLimitExceeded', 'upload_limit', NOW);
    const at = dispatchAtOf({
      status: 'publishing',
      slotAt: '2026-11-28T13:00:00.000Z',
      publishNotBefore: item.retryAt,
      outcomes: [item],
    });
    expect(at).toEqual(new Date('2026-11-27T18:00:00.000Z'));
  });

  it('stamps nextEventAt for processing, upload-pending and continue waits', () => {
    const processing = outcome({ attempts: 2 });
    processingOutcome(processing, { id: 'container-1', checks: 1, firstCheckAt: NOW.toISOString() }, NOW);
    expect(processing.retryAt).not.toBeNull();
    expect(processing.nextEventAt).toBe(processing.retryAt);

    const pending = outcome({ attempts: 2 });
    uploadPendingOutcome(
      pending,
      { kind: 'youtube', v: 1, restarts: 0, sessionUri: 'https://upload.example/session', offset: 0, total: 10 },
      NOW,
    );
    expect(pending.nextEventAt).toBe('2026-11-27T12:00:05.000Z');
    expect(pending.nextEventAt).toBe(pending.retryAt);

    const continued = outcome({ attempts: 2 });
    continueOutcome(continued, NOW);
    expect(continued.nextEventAt).toBe(NOW.toISOString());
  });

  it('parks reconciliation at its scheduled check without burning an attempt and keeps evidence on publish_unknown', () => {
    const nextCheckAt = new Date(NOW.getTime() + 30 * 60_000).toISOString();
    const remote = {
      id: 'container-1',
      checks: 8,
      firstCheckAt: NOW.toISOString(),
      stage: 'reconciling' as const,
      publishAttemptedAt: NOW.toISOString(),
      nextCheckAt,
    };
    const processing = outcome({ attempts: 3 });
    processingOutcome(processing, remote, NOW);
    expect(processing).toMatchObject({ status: 'retrying', code: 'publish_processing', attempts: 2, retryAt: nextCheckAt });
    expect(processing.pendingRemote).toEqual(remote);

    const unknown = outcome({ attempts: 1, pendingRemote: remote });
    failOutcome(unknown, 'may already have published', 'publish_unknown', NOW, 'container container-1');
    expect(unknown).toMatchObject({ status: 'failed', code: 'publish_unknown', requiresUser: true });
    expect(unknown.pendingRemote).toEqual(remote);
  });

  it('clears a stale nextEventAt when the outcome turns terminal', () => {
    const failed = outcome({ attempts: 1, nextEventAt: '2026-11-27T18:00:00.000Z' });
    failOutcome(failed, 'token revoked', 'token_expired', NOW);
    expect(failed).not.toHaveProperty('nextEventAt');

    const unknown = outcome({ attempts: 1, inProgressWaitSeconds: 1860, nextEventAt: '2026-11-27T18:00:00.000Z' });
    failOutcome(unknown, 'still publishing', 'publish_in_progress', NOW);
    expect(unknown.code).toBe('publish_unknown');
    expect(unknown).not.toHaveProperty('nextEventAt');

    const exhausted = outcome({ attempts: 3, nextEventAt: '2026-11-27T18:00:00.000Z' });
    exhaustOutcome(exhausted);
    expect(exhausted).not.toHaveProperty('nextEventAt');

    const published = outcome({ attempts: 1, nextEventAt: '2026-11-27T18:00:00.000Z' });
    publishOutcome(published, { videoUrl: 'https://youtube.example/watch?v=1' });
    expect(published).not.toHaveProperty('nextEventAt');

    const pending = outcome({ attempts: 1, nextEventAt: '2026-11-27T18:00:00.000Z', detail: 'old detail' });
    failPendingOutcomes([pending], 'hops spent');
    expect(pending).not.toHaveProperty('nextEventAt');
    expect(pending.detail).toBe('old detail');
    expect(pending.error).toBe('hops spent');
  });
});

describe('exhaustOutcome and publishOutcome', () => {
  it('exhaust is terminal without user copy', () => {
    const item = outcome({ attempts: 3 });
    exhaustOutcome(item);
    expect(item).toMatchObject({ status: 'failed', code: 'retries_exhausted', requiresUser: true });
    expect(isTerminal(item)).toBe(true);
  });

  it('publish copies the links and the string warnings only, and clears a failure', () => {
    const item = outcome({ attempts: 1, error: 'old', code: 'transient' });
    publishOutcome(item, { videoUrl: 'https://yt/1', postId: 'p1', warnings: ['first_comment_failed', 7, ''] });
    expect(item).toMatchObject({
      status: 'published',
      code: null,
      error: null,
      videoUrl: 'https://yt/1',
      postId: 'p1',
      warnings: ['first_comment_failed'],
    });
  });

  it('publish clears stale warnings when the result has none or a non-list', () => {
    const item = outcome({ warnings: ['stale'] });
    publishOutcome(item, { warnings: 'nope' });
    expect(item.warnings).toBeUndefined();
  });
});

describe('isTerminal, isDue and priorAttempts', () => {
  it('published and user failures are terminal, a transient failure only at the cap', () => {
    expect(isTerminal(outcome({ status: 'published' }))).toBe(true);
    expect(isTerminal(outcome({ status: 'failed', requiresUser: true }))).toBe(true);
    expect(isTerminal(outcome({ status: 'failed', code: 'publish_rejected' }))).toBe(true);
    expect(isTerminal(outcome({ status: 'failed', code: 'transient', attempts: 2 }))).toBe(false);
    expect(isTerminal(outcome({ status: 'failed', code: 'transient', attempts: 3 }))).toBe(true);
    expect(isTerminal(outcome({ status: 'retrying' }))).toBe(false);
    expect(isTerminal(undefined)).toBe(false);
  });

  it('a retrying outcome is due only once its wake time has passed', () => {
    expect(isDue(outcome({ status: 'retrying', retryAt: '2026-11-27T12:00:30.000Z' }), NOW)).toBe(false);
    expect(isDue(outcome({ status: 'retrying', retryAt: '2026-11-27T12:00:00.000Z' }), NOW)).toBe(true);
    expect(isDue(outcome({ status: 'retrying', retryAt: null }), NOW)).toBe(true);
    expect(isDue(outcome({ status: 'retrying', retryAt: 'not a date' }), NOW)).toBe(true);
    expect(isDue(outcome({ status: 'retrying', attempts: 3, retryAt: '2030-01-01T00:00:00.000Z' }), NOW)).toBe(true);
    expect(isDue(undefined, NOW)).toBe(true);
    expect(isDue(outcome({ status: 'published' }), NOW)).toBe(false);
  });

  it('a new account starts at zero, a legacy slot keeps the slot counter, a legacy outcome too', () => {
    expect(priorAttempts(undefined, 5, false)).toBe(0);
    expect(priorAttempts(undefined, 2, true)).toBe(2);
    expect(priorAttempts(outcome({ attempts: 2 }), 5, false)).toBe(2);
    expect(priorAttempts(outcome({ attempts: null }), 4, false)).toBe(4);
  });
});

describe('hasLiveOutcome', () => {
  it('is false with no outcomes or only terminal ones, true while any account still has live work', () => {
    expect(hasLiveOutcome([])).toBe(false);
    expect(hasLiveOutcome([outcome({ status: 'published' })])).toBe(true);
    expect(hasLiveOutcome([outcome({ status: 'retrying' })])).toBe(true);
    expect(hasLiveOutcome([outcome({ status: 'failed', code: 'transient', attempts: 2 })])).toBe(false);
    expect(hasLiveOutcome([outcome({ status: 'failed', requiresUser: true })])).toBe(false);
    expect(hasLiveOutcome([outcome({ status: 'failed', code: 'publish_rejected' })])).toBe(false);
  });
});

describe('index and upsert', () => {
  it('keys outcomes by provider, account and video', () => {
    const a = outcome();
    const b = outcome({ accountId: 'yt-2' });
    const index = indexOutcomes([a, b]);
    expect(index.get(outcomeKey('youtube', 'yt-2', 'clip.mp4'))).toBe(b);
  });

  it('upsert replaces the same key and appends a new one', () => {
    const list = [outcome({ attempts: 1 })];
    upsertOutcome(list, outcome({ attempts: 2 }));
    upsertOutcome(list, outcome({ accountId: 'yt-2' }));
    expect(list.map((item) => [item.accountId, item.attempts])).toEqual([
      ['yt-1', 2],
      ['yt-2', 1],
    ]);
  });
});

describe('parked work across failures', () => {
  const remote = { id: 'c1', checks: 2, firstCheckAt: '2026-12-11T12:00:00.000Z' };
  const state = { kind: 'youtube' as const, v: 1 as const, sessionUri: 'https://up.example/s', offset: 1, total: 2, restarts: 2 };
  const now = new Date('2026-12-11T12:05:00.000Z');

  it('keeps a pending container across a transient failure so the retry checks it instead of posting again', () => {
    const outcome = { ...blankOutcome('instagram', 'ig-1', 'clip.mp4', 1), pendingRemote: remote };
    failOutcome(outcome, 'aborted', 'transient', now);
    expect(outcome.pendingRemote).toEqual(remote);
  });

  it('drops a definitively dead remote job while retrying so the next attempt creates a fresh one', () => {
    const outcome = { ...blankOutcome('bluesky', 'did-1', 'clip.mp4', 2), pendingRemote: remote };
    failOutcome(outcome, 'Bluesky video processing failed', 'transient', now, 'Failed to process video', 7200, true);
    expect(outcome.status).toBe('retrying');
    expect(outcome.pendingRemote).toBeUndefined();
    expect(outcome.detail).toBe('Failed to process video');
  });

  it('drops the pending container once the failure is final', () => {
    const outcome = { ...blankOutcome('instagram', 'ig-1', 'clip.mp4', 1), pendingRemote: remote };
    failOutcome(outcome, 'rejected', 'publish_rejected', now);
    expect(outcome.pendingRemote).toBeUndefined();
  });

  it('never reuses a saved upload session after a failure unless the handler hands it back', () => {
    const outcome = { ...blankOutcome('youtube', 'yt-1', 'clip.mp4', 1), uploadState: state };
    failOutcome(outcome, 'session expired', 'transient', now);
    expect(outcome.uploadState).toBeUndefined();
  });
});
