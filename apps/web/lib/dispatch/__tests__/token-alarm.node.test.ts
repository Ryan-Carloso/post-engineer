import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cancelTokenAlarm,
  cancelTokenAlarmWith,
  GONE_ACCOUNT_CANCEL_VERSION,
  resyncTokenAlarmWith,
  syncTokenAlarm,
  syncTokenAlarmWith,
  tokenAlarmAt,
} from '@/lib/dispatch/token-alarm';
import { BLOGGER_TOKEN_REFRESH_WINDOW_MS, TOKEN_REFRESH_WINDOW_MS, TUMBLR_TOKEN_REFRESH_WINDOW_MS } from '@/lib/social-token-refresh';
import { alarmHarness } from '@/test/alarm-deps';

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({ from: vi.fn() }) }));

const ACCOUNT = '00000000-0000-4000-8000-0000000000c1';
const NOW = new Date('2030-01-01T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const EXPIRES = new Date(NOW.getTime() + 60 * DAY);
const DUE = new Date(EXPIRES.getTime() - TOKEN_REFRESH_WINDOW_MS);

describe('tokenAlarmAt', () => {
  it('is the expiry minus the provider refresh window', () => {
    expect(tokenAlarmAt(EXPIRES, NOW, null, 'instagram')).toEqual(DUE);
    const bloggerExpires = new Date(NOW.getTime() + DAY);
    expect(tokenAlarmAt(bloggerExpires, NOW, null, 'blogger')).toEqual(
      new Date(bloggerExpires.getTime() - BLOGGER_TOKEN_REFRESH_WINDOW_MS),
    );
  });

  it('is now for a token already inside the window or already expired', () => {
    expect(tokenAlarmAt(new Date(NOW.getTime() + DAY), NOW, null, 'instagram')).toEqual(NOW);
    expect(tokenAlarmAt(NOW, NOW, null, 'instagram')).toEqual(NOW);
    expect(tokenAlarmAt(new Date(NOW.getTime() - 1), NOW, null, 'instagram')).toEqual(NOW);
  });

  it('is always after the fire that re-arms it, so the Worker accepts the higher version', () => {
    expect(tokenAlarmAt(new Date(NOW.getTime() + DAY), NOW, NOW, 'instagram')).toEqual(new Date(NOW.getTime() + 1));
  });

  it('uses the five-minute Tumblr window when the provider is known', () => {
    expect(tokenAlarmAt(EXPIRES, NOW, null, 'tumblr')).toEqual(
      new Date(EXPIRES.getTime() - TUMBLR_TOKEN_REFRESH_WINDOW_MS),
    );
    expect(tokenAlarmAt(new Date(NOW.getTime() + 10 * 60 * 1000), NOW, null, 'tumblr')).toEqual(new Date(NOW.getTime() + 5 * 60 * 1000));
    expect(tokenAlarmAt(new Date(NOW.getTime() + 4 * 60 * 1000), NOW, null, 'tumblr')).toEqual(NOW);
  });

  it('drops an expired token on resync instead of re-arming it at now', () => {
    expect(tokenAlarmAt(NOW, NOW, NOW, 'instagram')).toBeNull();
    expect(tokenAlarmAt(new Date(NOW.getTime() - 1), NOW, NOW, 'blogger')).toBeNull();
  });
});

describe('syncTokenAlarmWith', () => {
  it('sets token:<accountId> at expiry minus the window, versioned by that time in ms', async () => {
    const h = alarmHarness({}, { now: NOW });
    expect(await syncTokenAlarmWith(h.deps, ACCOUNT, EXPIRES.toISOString(), 'instagram')).toBe('scheduled');
    expect(h.wakeup.set).toHaveBeenCalledWith(`token:${ACCOUNT}`, DUE, DUE.getTime());
  });

  it('arms a Tumblr account at expiry minus five minutes', async () => {
    const h = alarmHarness({}, { now: NOW });
    const due = new Date(EXPIRES.getTime() - TUMBLR_TOKEN_REFRESH_WINDOW_MS);
    expect(await syncTokenAlarmWith(h.deps, ACCOUNT, EXPIRES.toISOString(), 'tumblr')).toBe('scheduled');
    expect(h.wakeup.set).toHaveBeenCalledWith(`token:${ACCOUNT}`, due, due.getTime());
  });

  it('sets nothing for a token without expiry and schedules an expired token immediately', async () => {
    const h = alarmHarness({}, { now: NOW });
    expect(await syncTokenAlarmWith(h.deps, ACCOUNT, null, 'instagram')).toBe('none');
    expect(h.wakeup.set).not.toHaveBeenCalled();
    expect(await syncTokenAlarmWith(h.deps, ACCOUNT, new Date(NOW.getTime() - 1), 'instagram')).toBe('scheduled');
    expect(h.wakeup.set).toHaveBeenCalledWith(`token:${ACCOUNT}`, NOW, NOW.getTime());
  });

  it('uses the shorter Blogger window', async () => {
    const h = alarmHarness({}, { now: NOW });
    const bloggerExpires = new Date(NOW.getTime() + DAY);
    const due = new Date(bloggerExpires.getTime() - BLOGGER_TOKEN_REFRESH_WINDOW_MS);
    expect(await syncTokenAlarmWith(h.deps, ACCOUNT, bloggerExpires, 'blogger')).toBe('scheduled');
    expect(h.wakeup.set).toHaveBeenCalledWith(`token:${ACCOUNT}`, due, due.getTime());
  });

  it('logs and answers failed when the Worker is down', async () => {
    const h = alarmHarness({}, { now: NOW, failWakeup: true });
    expect(await syncTokenAlarmWith(h.deps, ACCOUNT, EXPIRES, 'instagram')).toBe('failed');
    expect(h.warn).toHaveBeenCalledTimes(1);
  });
});

describe('resyncTokenAlarmWith', () => {
  it('re-reads an Instagram or Threads account and sets its alarm after the fire', async () => {
    const h = alarmHarness(
      { social_accounts: { [ACCOUNT]: { provider: 'threads', token_expires_at: EXPIRES.toISOString() } } },
      { now: NOW },
    );
    expect(await resyncTokenAlarmWith(h.deps, ACCOUNT, NOW)).toBe('scheduled');
    expect(h.wakeup.set).toHaveBeenCalledWith(`token:${ACCOUNT}`, DUE, DUE.getTime());
  });

  it('re-arms a Tumblr account with the five-minute window', async () => {
    const h = alarmHarness(
      { social_accounts: { [ACCOUNT]: { provider: 'tumblr', token_expires_at: EXPIRES.toISOString() } } },
      { now: NOW },
    );
    const due = new Date(EXPIRES.getTime() - TUMBLR_TOKEN_REFRESH_WINDOW_MS);
    expect(await resyncTokenAlarmWith(h.deps, ACCOUNT, NOW)).toBe('scheduled');
    expect(h.wakeup.set).toHaveBeenCalledWith(`token:${ACCOUNT}`, due, due.getTime());
  });

  it('sets nothing for a deleted account or another provider', async () => {
    const h = alarmHarness(
      { social_accounts: { other: { provider: 'linkedin', token_expires_at: EXPIRES.toISOString() } } },
      { now: NOW },
    );
    expect(await resyncTokenAlarmWith(h.deps, ACCOUNT, NOW)).toBe('none');
    expect(await resyncTokenAlarmWith(h.deps, 'other', NOW)).toBe('none');
    expect(h.wakeup.set).not.toHaveBeenCalled();
  });
});

describe('cancelTokenAlarmWith', () => {
  it('cancels with the highest version, since a deleted account id never comes back', async () => {
    const h = alarmHarness({});
    await cancelTokenAlarmWith(h.deps, ACCOUNT);
    expect(h.wakeup.cancel).toHaveBeenCalledWith(`token:${ACCOUNT}`, GONE_ACCOUNT_CANCEL_VERSION);
  });

  it('never throws when the Worker is down', async () => {
    const h = alarmHarness({}, { failWakeup: true });
    expect(await cancelTokenAlarmWith(h.deps, ACCOUNT)).toBe('failed');
  });
});

describe('interval mode', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('never calls the Worker', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubEnv('PUBLISH_DISPATCH', '');
    expect(await syncTokenAlarm(ACCOUNT, EXPIRES, 'threads')).toBe('interval');
    expect(await cancelTokenAlarm(ACCOUNT)).toBe('interval');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
