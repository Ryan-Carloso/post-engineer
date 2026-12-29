import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));

import { logger } from '@/lib/logger';
import {
  notifyPublishFailed,
  notifyPublishRetrying,
  notifyPublishPartial,
  notifyThumbnailNotApplied,
  resetOwnerMailWarningForTests,
  type MailDb,
  type OwnerMailDeps,
} from '@/lib/publisher/owner-mail';

const ENV = { apiKey: 'resend-key', from: '"Post Engineer <hi@example.com>"', appUrl: 'https://app.example.com/' };

interface BuildOptions {
  claim?: boolean | 'error';
  email?: string | null;
  accounts?: unknown;
  response?: { ok: boolean; status?: number };
  budget?: string | null | 'error';
  causeClaim?: boolean | 'error' | ((key: string) => boolean | 'error');
  suppressed?: string[];
  mutes?: unknown[] | 'error';
}

function rpcResult(options: BuildOptions, fn: string, args: Record<string, unknown>) {
  if (fn === 'claim_owner_alert_budget') {
    if (options.budget === 'error') return { data: null, error: { message: 'budget rpc down' } };
    return { data: options.budget === undefined ? 'budget:nonactionable:test-1' : options.budget, error: null };
  }
  if (fn === 'list_owner_alert_suppressed') return { data: options.suppressed ?? [], error: null };
  if (fn !== 'claim_owner_alert') return { data: null, error: null };
  const key = String(args.p_dedup_key ?? '');
  if (key.startsWith('publish-cause:')) {
    const claim = typeof options.causeClaim === 'function' ? options.causeClaim(key) : (options.causeClaim ?? true);
    return claim === 'error' ? { data: null, error: { message: 'cause rpc down' } } : { data: claim, error: null };
  }
  return options.claim === 'error' ? { data: null, error: { message: 'rpc down' } } : { data: options.claim ?? true, error: null };
}

function build(options: BuildOptions = {}) {
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => rpcResult(options, fn, args));
  const getUserById = vi.fn(
    async (): Promise<{ data: { user: { email?: string | null } | null } | null; error: unknown }> => ({
      data: { user: { email: options.email === undefined ? 'owner@example.com' : options.email } },
      error: null,
    }),
  );
  const select = vi.fn(() => ({
    eq: vi.fn(async () => ({
      data:
        options.accounts ??
        [{ provider: 'youtube', provider_account_id: 'yt-1', account_name: 'Maya Channel' }, 'junk', { provider: 'x' }],
      error: null,
    })),
  }));
  const supabase: MailDb = { rpc, auth: { admin: { getUserById } }, from: vi.fn((table: string) => {
    if (table !== 'attention_mutes') return { select };
    const mutes = options.mutes === 'error'
      ? { data: null, error: { message: 'mutes down' } }
      : { data: options.mutes ?? [], error: null };
    return { select: () => ({ eq: async () => mutes }) };
  }) };
  const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => ({ ok: options.response?.ok ?? true, status: options.response?.status ?? 200 }) as Response);
  const deps: OwnerMailDeps = { supabase, fetch: fetchMock, env: ENV };
  return { deps, rpc, fetchMock, getUserById };
}

function sentBody(fetchMock: ReturnType<typeof build>['fetchMock']): { subject: string; html: string; text: string; to: string[]; from: string } {
  const init = fetchMock.mock.calls[0]![1]!;
  return JSON.parse(String(init.body));
}

const FAILED = {
  userId: 'user-1',
  slotId: 'slot-1',
  title: 'Porto in one minute',
  reason: 'all providers failed: youtube token=SECRET',
  persona: 'Maya',
  failures: [{ provider: 'youtube', accountId: 'yt-1', reason: 'token revoked' }],
};

describe('notifyPublishFailed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetOwnerMailWarningForTests();
  });

  it('claims the legacy dedup key and mails the owner with the persona, the scrubbed reason and the failed account', async () => {
    const { deps, rpc, fetchMock } = build();
    await notifyPublishFailed(FAILED, deps);

    expect(rpc).toHaveBeenCalledWith('claim_owner_alert', { p_user_id: 'user-1', p_dedup_key: 'publish:slot-1', p_window_days: null });
    const init = fetchMock.mock.calls[0]![1]!;
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer resend-key');
    const body = sentBody(fetchMock);
    expect(body.subject).toBe('A post could not be published');
    expect(body.to).toEqual(['owner@example.com']);
    expect(body.from).toBe('Post Engineer <hi@example.com>');
    expect(body.text).toContain('Porto in one minute');
    expect(body.text).toContain('Persona: Maya');
    expect(body.text).toContain('What happened: all providers failed: youtube token=[redacted]');
    expect(body.text).not.toContain('SECRET');
    expect(body.text).toContain('YouTube — Maya Channel — token revoked');
    expect(body.text).toContain('Open the post: https://app.example.com/posts/slot-1');
    expect(body.text).toContain('Reconnect accounts: https://app.example.com/accounts');
    expect(body.html).toContain('<a href="https://app.example.com/posts/slot-1">Open the post</a>');
  });

  it('falls back to the raw account id and to the provider label when the name is unknown', async () => {
    const { deps, fetchMock } = build({ accounts: [] });
    await notifyPublishFailed(
      { ...FAILED, failures: [{ provider: 'mastodon', accountId: 'ru-9', reason: '' }, { provider: 'fanvue', accountId: '', reason: 'x' }] },
      deps,
    );
    const { text } = sentBody(fetchMock);
    expect(text).toContain('Mastodon — ru-9');
    expect(text).toContain('Fanvue — Fanvue — x');
  });

  it('uses the Tumblr label and blog name for failure lines', async () => {
    const { deps, fetchMock } = build({
      accounts: [{ provider: 'tumblr', provider_account_id: 'uuid-1', account_name: 'Alpha Blog' }],
    });
    await notifyPublishFailed(
      {
        ...FAILED,
        failures: [
          { provider: 'tumblr', accountId: 'uuid-1', reason: 'rate limited' },
          { provider: 'tumblr', accountId: 'unknown', reason: '' },
        ],
      },
      deps,
    );
    const { text } = sentBody(fetchMock);
    expect(text).toContain('Tumblr — Alpha Blog — rate limited');
    expect(text).toContain('Tumblr — unknown');
  });

  it('escapes user text in the HTML card', async () => {
    const { deps, fetchMock } = build();
    await notifyPublishFailed({ ...FAILED, title: '<b>Hi & "bye"</b>' }, deps);
    expect(sentBody(fetchMock).html).toContain('&lt;b&gt;Hi &amp; &quot;bye&quot;&lt;/b&gt;');
  });

  it('skips the account lookup and lines when there are no failures', async () => {
    const { deps, fetchMock } = build();
    await notifyPublishFailed({ ...FAILED, failures: [], persona: null, title: '   ' }, deps);
    const { text } = sentBody(fetchMock);
    expect(text).toContain('A scheduled post');
    expect(text).not.toContain('Persona:');
    expect(deps.supabase!.from).not.toHaveBeenCalled();
  });

  it('does nothing without an owner or a slot', async () => {
    const { deps, rpc } = build();
    await notifyPublishFailed({ ...FAILED, userId: null }, deps);
    await notifyPublishFailed({ ...FAILED, slotId: '' }, deps);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('does not email when the alert was already claimed', async () => {
    const { deps, fetchMock } = build({ claim: false });
    await notifyPublishFailed(FAILED, deps);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('logs and sends nothing when the claim fails', async () => {
    const { deps, fetchMock } = build({ claim: 'error' });
    await notifyPublishFailed(FAILED, deps);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith('[OWNER_ALERT] claim failed', expect.any(Error));
  });

  it('releases the claim when the owner has no email', async () => {
    const { deps, rpc, fetchMock } = build({ email: null });
    await notifyPublishFailed(FAILED, deps);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith('release_owner_alert', { p_user_id: 'user-1', p_dedup_key: 'publish:slot-1' });
  });

  it('releases the claim and logs when Resend rejects the email', async () => {
    const { deps, rpc } = build({ response: { ok: false, status: 422 } });
    await notifyPublishFailed(FAILED, deps);
    expect(rpc).toHaveBeenCalledWith('release_owner_alert', { p_user_id: 'user-1', p_dedup_key: 'publish:slot-1' });
    expect(logger.error).toHaveBeenCalledWith('[OWNER_ALERT] Resend rejected the email', expect.any(Error));
  });

  it('releases the claim and never raises when the send throws', async () => {
    const { deps, rpc } = build();
    deps.fetch = vi.fn(async () => {
      throw new TypeError('network down');
    });
    await expect(notifyPublishFailed(FAILED, deps)).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledWith('release_owner_alert', expect.anything());
    expect(logger.error).toHaveBeenCalledWith('[OWNER_ALERT] send failed', expect.objectContaining({ message: 'TypeError' }));
  });

  it('still returns when the release itself fails after a send failure', async () => {
    const { deps, rpc } = build();
    rpc.mockImplementation(async (fn: string) => {
      if (fn === 'claim_owner_alert') return { data: true, error: null };
      if (fn === 'claim_owner_alert_budget') return { data: 'budget:nonactionable:test-1', error: null };
      if (fn === 'list_owner_alert_suppressed') return { data: [], error: null };
      throw new Error('release down');
    });
    deps.fetch = vi.fn(async () => {
      throw new TypeError('network down');
    });
    await expect(notifyPublishFailed(FAILED, deps)).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledWith('[OWNER_ALERT] release failed', expect.any(Error));
  });

  it('logs a release rpc error', async () => {
    const { deps, rpc } = build({ email: null });
    rpc.mockImplementation(async (fn: string) => {
      if (fn === 'claim_owner_alert') return { data: true, error: null };
      if (fn === 'claim_owner_alert_budget') return { data: 'budget:nonactionable:test-1', error: null };
      if (fn === 'list_owner_alert_suppressed') return { data: [], error: null };
      return { data: null, error: { message: 'cannot release' } };
    });
    await notifyPublishFailed(FAILED, deps);
    expect(logger.error).toHaveBeenCalledWith('[OWNER_ALERT] release failed', expect.objectContaining({ message: 'cannot release' }));
  });

  it('warns once and sends nothing when Resend is not configured', async () => {
    const { deps, rpc } = build();
    deps.env = { apiKey: '', from: '', appUrl: ENV.appUrl };
    vi.stubEnv('RESEND_API_KEY', undefined);
    vi.stubEnv('ACCOUNT_BREAK_FROM', undefined);
    await notifyPublishFailed(FAILED, deps);
    await notifyPublishFailed(FAILED, deps);
    expect(rpc).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    vi.unstubAllEnvs();
  });

  it('releases the claim when the owner lookup errors', async () => {
    const { deps, getUserById, rpc } = build();
    getUserById.mockResolvedValue({ data: null, error: new Error('auth down') });
    await notifyPublishFailed(FAILED, deps);
    expect(rpc).toHaveBeenCalledWith('release_owner_alert', expect.anything());
  });
});

describe('notifyPublishPartial', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetOwnerMailWarningForTests();
  });

  it('lists each account that did not get the post under the partial dedup key', async () => {
    const { deps, rpc, fetchMock } = build();
    await notifyPublishPartial({ userId: 'user-1', slotId: 'slot-1', title: 'Porto', persona: 'Maya', failures: FAILED.failures }, deps);
    expect(rpc).toHaveBeenCalledWith('claim_owner_alert', { p_user_id: 'user-1', p_dedup_key: 'publish-partial:slot-1', p_window_days: null });
    const body = sentBody(fetchMock);
    expect(body.subject).toBe('A post did not reach every account');
    expect(body.text).toContain('These accounts did not get the post:');
    expect(body.text).toContain('YouTube — Maya Channel — token revoked');
  });

  it('sends nothing without failures, an owner or a slot', async () => {
    const { deps, rpc } = build();
    await notifyPublishPartial({ userId: 'user-1', slotId: 'slot-1', title: 'Porto', persona: null, failures: [] }, deps);
    await notifyPublishPartial({ userId: null, slotId: 'slot-1', title: 'Porto', persona: null, failures: FAILED.failures }, deps);
    await notifyPublishPartial({ userId: 'user-1', slotId: '', title: 'Porto', persona: null, failures: FAILED.failures }, deps);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('uses the site origin when no app url is configured', async () => {
    const { deps, fetchMock } = build();
    deps.env = { ...ENV, appUrl: '' };
    vi.stubEnv('NEXT_PUBLIC_APP_URL', undefined);
    await notifyPublishPartial({ userId: 'user-1', slotId: 'slot-1', title: 'Porto', persona: null, failures: FAILED.failures }, deps);
    expect(sentBody(fetchMock).text).toMatch(/Open the post: https?:\/\/[^\s]+\/posts\/slot-1/);
    vi.unstubAllEnvs();
  });
});

describe('notifyThumbnailNotApplied', () => {
  const MAIL = {
    userId: 'user-1',
    slotId: 'slot-1',
    title: 'Porto in one minute',
    persona: 'Maya',
    notices: [{ provider: 'youtube', accountId: 'yt-1', code: 'THUMBNAIL_CHANNEL_UNVERIFIED' as const }],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    resetOwnerMailWarningForTests();
  });

  it('claims one alert per channel per day and tells the owner to verify the channel', async () => {
    const { deps, rpc, fetchMock } = build();
    await notifyThumbnailNotApplied(MAIL, deps);

    expect(rpc).toHaveBeenCalledWith('claim_owner_alert', { p_user_id: 'user-1', p_dedup_key: 'thumbnail:youtube:yt-1', p_window_days: 1 });
    const body = sentBody(fetchMock);
    expect(body.subject).toBe('A video went live without its custom thumbnail');
    expect(body.to).toEqual(['owner@example.com']);
    expect(body.text).toContain('Porto in one minute');
    expect(body.text).toContain('Persona: Maya');
    expect(body.text).toContain('YouTube — Maya Channel — YouTube only accepts custom thumbnails on verified channels. Verify the channel at youtube.com/verify');
    expect(body.text).toContain('Open the post: https://app.example.com/posts/slot-1');
    expect(body.text).not.toContain('Reconnect accounts');
  });

  it('uses the generic reason for any other thumbnail failure', async () => {
    const { deps, fetchMock } = build();
    await notifyThumbnailNotApplied({ ...MAIL, notices: [{ provider: 'youtube', accountId: 'yt-1', code: 'THUMBNAIL_FAILED' }] }, deps);
    expect(sentBody(fetchMock).text).toContain('The thumbnail could not be set. Set it in YouTube Studio.');
  });

  it('keys the alert on every channel of the post, in a stable order', async () => {
    const { deps, rpc } = build();
    await notifyThumbnailNotApplied(
      {
        ...MAIL,
        notices: [
          { provider: 'youtube', accountId: 'yt-2', code: 'THUMBNAIL_FAILED' },
          { provider: 'youtube', accountId: 'yt-1', code: 'THUMBNAIL_FAILED' },
        ],
      },
      deps,
    );
    expect(rpc).toHaveBeenCalledWith('claim_owner_alert', expect.objectContaining({ p_dedup_key: 'thumbnail:youtube:yt-1,youtube:yt-2' }));
  });

  it('does not email when the channel was already told today', async () => {
    const { deps, fetchMock } = build({ claim: false });
    await notifyThumbnailNotApplied(MAIL, deps);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends nothing without an owner, a slot or a notice', async () => {
    const { deps, rpc } = build();
    await notifyThumbnailNotApplied({ ...MAIL, userId: null }, deps);
    await notifyThumbnailNotApplied({ ...MAIL, slotId: '' }, deps);
    await notifyThumbnailNotApplied({ ...MAIL, notices: [] }, deps);
    expect(rpc).not.toHaveBeenCalled();
  });
});


describe('notifyPublishRetrying', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetOwnerMailWarningForTests();
  });

  it('says the retry happens on its own at the scheduled time, without promising another email', async () => {
    const { deps, rpc, fetchMock } = build();
    await notifyPublishRetrying(
      { ...FAILED, retryAt: '2026-12-15T12:00:00.000Z' },
      deps,
    );
    expect(rpc).toHaveBeenCalledWith('claim_owner_alert', {
      p_user_id: 'user-1',
      p_dedup_key: 'publish-retry:slot-1',
      p_window_days: null,
    });
    const body = sentBody(fetchMock);
    expect(body.subject).toBe('A post failed and will retry on its own');
    expect(body.text).toContain('We will retry automatically at 2026-12-15T12:00:00.000Z. You do not need to do anything.');
    expect(body.text).not.toContain('email you again');
    expect(body.text).toContain('YouTube — Maya Channel — token revoked');
  });

  it('does nothing without an owner, a slot or a retry time', async () => {
    const { deps, rpc } = build();
    await notifyPublishRetrying({ ...FAILED, userId: null, retryAt: '2026-12-15T12:00:00.000Z' }, deps);
    await notifyPublishRetrying({ ...FAILED, slotId: '', retryAt: '2026-12-15T12:00:00.000Z' }, deps);
    await notifyPublishRetrying({ ...FAILED, retryAt: '' }, deps);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('notifyPublishFailed attempt dedup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetOwnerMailWarningForTests();
  });

  it('keys the final failure on the attempt so a later failure emails again', async () => {
    const { deps, rpc } = build();
    await notifyPublishFailed({ ...FAILED, attempt: 4 }, deps);
    expect(rpc).toHaveBeenCalledWith('claim_owner_alert', {
      p_user_id: 'user-1',
      p_dedup_key: 'publish:slot-1:4',
      p_window_days: null,
    });
  });
});

describe('publish failure email caps', () => {
  const RC = { provider: '3speak', accountId: 'projeto-europa', reason: 'RC mana regenerates on its own.', code: 'rc_quota', requiresUser: false };
  const LIMIT = { provider: 'youtube', accountId: 'yt-1', reason: 'upload limit', code: 'upload_limit', requiresUser: false };
  const TOKEN = { provider: 'youtube', accountId: 'yt-1', reason: 'reconnect YouTube', code: 'token_expired', requiresUser: true };

  beforeEach(() => {
    vi.clearAllMocks();
    resetOwnerMailWarningForTests();
  });

  it('suppresses a second email for the same account, platform and cause inside the window', async () => {
    const { deps, rpc, fetchMock } = build({ causeClaim: false });
    await notifyPublishRetrying({ ...FAILED, failures: [RC], retryAt: '2026-12-26T12:00:00.000Z' }, deps);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith('claim_owner_alert', {
      p_user_id: 'user-1',
      p_dedup_key: 'publish-cause:3speak:projeto-europa:rc_quota',
      p_window_days: 5,
    });
    expect(rpc).toHaveBeenCalledWith('record_owner_alert_suppressed', {
      p_user_id: 'user-1',
      p_dedup_key: 'suppressed:3speak:projeto-europa:rc_quota',
    });
    expect(rpc).toHaveBeenCalledWith('release_owner_alert', {
      p_user_id: 'user-1',
      p_dedup_key: 'budget:nonactionable:test-1',
    });
  });

  it('lets a different cause through the per-cause cap', async () => {
    const { deps, fetchMock } = build({ causeClaim: (key) => key.endsWith(':upload_limit') });
    await notifyPublishFailed({ ...FAILED, failures: [LIMIT] }, deps);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentBody(fetchMock).text).toContain('YouTube — Maya Channel — upload limit');
  });

  it('suppresses non-actionable mail when the user budget is spent and records the cause', async () => {
    const { deps, rpc, fetchMock } = build({ budget: null });
    await notifyPublishRetrying({ ...FAILED, failures: [RC], retryAt: '2026-12-26T12:00:00.000Z' }, deps);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith('record_owner_alert_suppressed', {
      p_user_id: 'user-1',
      p_dedup_key: 'suppressed:3speak:projeto-europa:rc_quota',
    });
    expect(rpc).not.toHaveBeenCalledWith('claim_owner_alert', expect.objectContaining({ p_window_days: 5 }));
  });

  it('never lets the budget silence an actionable failure', async () => {
    const { deps, rpc, fetchMock } = build({ budget: null });
    await notifyPublishFailed({ ...FAILED, failures: [TOKEN] }, deps);
    expect(rpc).not.toHaveBeenCalledWith('claim_owner_alert_budget', expect.anything());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('filters capped causes out of a mixed email and lists them as still failing', async () => {
    const { deps, fetchMock } = build({ causeClaim: (key) => !key.endsWith(':rc_quota') });
    await notifyPublishFailed({ ...FAILED, failures: [TOKEN, RC] }, deps);
    const { text } = sentBody(fetchMock);
    expect(text).toContain('YouTube — Maya Channel — reconnect YouTube');
    expect(text).toContain('Also still failing (not emailed again):');
    expect(text).toContain('3Speak — projeto-europa — 3Speak did not publish because the Hive account does not have enough RC mana');
  });

  it('lists previously suppressed causes in the next allowed email and clears them after it sends', async () => {
    const { deps, rpc, fetchMock } = build({ suppressed: ['suppressed:3speak:projeto-europa:rc_quota'] });
    await notifyPublishFailed({ ...FAILED, failures: [TOKEN] }, deps);
    const { text } = sentBody(fetchMock);
    expect(text).toContain('Also still failing (not emailed again):');
    expect(text).toContain('3Speak — projeto-europa');
    expect(rpc).toHaveBeenCalledWith('clear_owner_alert_suppressed', {
      p_user_id: 'user-1',
      p_keys: ['suppressed:3speak:projeto-europa:rc_quota'],
    });
  });

  it('keeps previously suppressed causes when the send fails and releases the claims', async () => {
    const { deps, rpc } = build({
      suppressed: ['suppressed:3speak:projeto-europa:rc_quota'],
      response: { ok: false, status: 422 },
    });
    await notifyPublishFailed({ ...FAILED, failures: [LIMIT] }, deps);
    expect(rpc).not.toHaveBeenCalledWith('clear_owner_alert_suppressed', expect.anything());
    expect(rpc).toHaveBeenCalledWith('release_owner_alert', { p_user_id: 'user-1', p_dedup_key: 'budget:nonactionable:test-1' });
    expect(rpc).toHaveBeenCalledWith('release_owner_alert', {
      p_user_id: 'user-1',
      p_dedup_key: 'publish-cause:youtube:yt-1:upload_limit',
    });
  });

  it('fails open for an actionable failure when a cause claim errors', async () => {
    const { deps, fetchMock } = build({ causeClaim: 'error' });
    await notifyPublishFailed({ ...FAILED, failures: [TOKEN] }, deps);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentBody(fetchMock).text).toContain('reconnect YouTube');
  });

  it('fails closed for a non-actionable failure when the budget claim errors', async () => {
    const { deps, rpc, fetchMock } = build({ budget: 'error' });
    await notifyPublishRetrying({ ...FAILED, failures: [RC], retryAt: '2026-12-26T12:00:00.000Z' }, deps);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith('record_owner_alert_suppressed', {
      p_user_id: 'user-1',
      p_dedup_key: 'suppressed:3speak:projeto-europa:rc_quota',
    });
  });

  it('fails closed for a non-actionable failure when its cause claim errors', async () => {
    const { deps, rpc, fetchMock } = build({ causeClaim: 'error' });
    await notifyPublishFailed({ ...FAILED, failures: [LIMIT] }, deps);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith('record_owner_alert_suppressed', {
      p_user_id: 'user-1',
      p_dedup_key: 'suppressed:youtube:yt-1:upload_limit',
    });
    expect(rpc).toHaveBeenCalledWith('release_owner_alert', { p_user_id: 'user-1', p_dedup_key: 'budget:nonactionable:test-1' });
  });

  it('records the cause as suppressed when the slot dedup claim denies the email', async () => {
    const { deps, rpc, fetchMock } = build({ claim: false });
    await notifyPublishFailed({ ...FAILED, failures: [LIMIT] }, deps);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith('record_owner_alert_suppressed', {
      p_user_id: 'user-1',
      p_dedup_key: 'suppressed:youtube:yt-1:upload_limit',
    });
    expect(rpc).toHaveBeenCalledWith('release_owner_alert', {
      p_user_id: 'user-1',
      p_dedup_key: 'publish-cause:youtube:yt-1:upload_limit',
    });
  });

  it('dedups repeated failures for the same provider, account and cause', async () => {
    const { deps, rpc, fetchMock } = build();
    await notifyPublishFailed({ ...FAILED, failures: [LIMIT, LIMIT] }, deps);
    const causeClaims = rpc.mock.calls.filter(
      ([fn, args]) => fn === 'claim_owner_alert' && String(args.p_dedup_key).startsWith('publish-cause:'),
    );
    expect(causeClaims).toHaveLength(1);
    expect(sentBody(fetchMock).text.match(/upload limit/g)).toHaveLength(1);
  });
});

describe('muted causes', () => {
  const RC_MUTE = { provider: '3speak', account_id: 'hive-1', code: 'rc_quota' };
  const RC_FAILURE = { provider: '3speak', accountId: 'hive-1', reason: 'low mana', code: 'rc_quota', requiresUser: false };
  const TOKEN_FAILURE = { provider: 'youtube', accountId: 'yt-1', reason: 'token revoked', code: 'token_expired', requiresUser: true };
  const RETRY_AT = '2026-12-30T12:00:00.000Z';

  beforeEach(() => {
    vi.clearAllMocks();
    resetOwnerMailWarningForTests();
  });

  it('sends nothing and claims nothing on retry, final and partial mails', async () => {
    const { deps, rpc, fetchMock } = build({ mutes: [RC_MUTE] });
    const mail = { ...FAILED, failures: [RC_FAILURE] };
    await notifyPublishRetrying({ ...mail, retryAt: RETRY_AT }, deps);
    await notifyPublishFailed(mail, deps);
    await notifyPublishPartial(mail, deps);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('still mails the other failures and leaves the muted cause out everywhere', async () => {
    const { deps, fetchMock } = build({ mutes: [RC_MUTE], suppressed: ['suppressed:3speak:hive-1:rc_quota'] });
    await notifyPublishPartial({ ...FAILED, failures: [RC_FAILURE, TOKEN_FAILURE] }, deps);
    const { text } = sentBody(fetchMock);
    expect(text).toContain('token revoked');
    expect(text).not.toContain('3Speak');
  });

  it('leaves the muted cause out of a mail that names no failure of its own', async () => {
    const { deps, fetchMock } = build({ mutes: [RC_MUTE], suppressed: ['suppressed:3speak:hive-1:rc_quota'] });
    await notifyPublishFailed({ ...FAILED, failures: [] }, deps);
    expect(sentBody(fetchMock).text).not.toContain('3Speak');
  });

  it('mails the same cause on another account', async () => {
    const { deps, fetchMock } = build({ mutes: [RC_MUTE] });
    await notifyPublishRetrying({ ...FAILED, failures: [{ ...RC_FAILURE, accountId: 'hive-2' }], retryAt: RETRY_AT }, deps);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends the mail when the mutes cannot be read', async () => {
    const { deps, fetchMock } = build({ mutes: 'error' });
    await notifyPublishRetrying({ ...FAILED, failures: [RC_FAILURE], retryAt: RETRY_AT }, deps);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
