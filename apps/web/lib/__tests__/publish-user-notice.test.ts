import { describe, expect, it } from 'vitest';
import { mergeBySlotAt, noticesFromOutcomes, presentPublishRow, providerLabel, PUBLISHING_OUTCOME_OR_FILTER, USER_NOTICE_OUTCOME_FILTER } from '../publish-user-notice';

const EMAIL = 'Bluesky did not publish because the email on this account is not verified. This is a problem with your account. Only you can fix it: verify the email on Bluesky.';

const emailOutcome = (video: string) => ({
  provider: 'bluesky',
  accountId: 'b1',
  video,
  status: 'failed',
  code: 'email_not_verified',
  requiresUser: true,
  notice: EMAIL,
});

describe('noticesFromOutcomes', () => {
  it('keeps a user-action failure while the other account is still retrying', () => {
    const { userNotices, providerFailures } = noticesFromOutcomes([
      emailOutcome('v1.mp4'),
      { provider: 'youtube', accountId: '', status: 'retrying', code: 'transient', attempts: 1 },
    ]);
    expect(userNotices).toEqual([
      { provider: 'bluesky', accountId: 'b1', code: 'email_not_verified', requiresUser: true, notice: EMAIL },
    ]);
    expect(providerFailures).toEqual([
      { provider: 'bluesky', accountId: 'b1', code: 'email_not_verified', status: 'failed', requiresUser: true, notice: EMAIL },
    ]);
  });

  it('lists one notice per account when a slot has several videos', () => {
    const { userNotices, providerFailures } = noticesFromOutcomes([emailOutcome('v1.mp4'), emailOutcome('v2.mp4')]);
    expect(userNotices).toHaveLength(1);
    expect(providerFailures).toHaveLength(1);
  });

  it('surfaces a parked publish_unknown outcome as a user notice', () => {
    const notice =
      'Fanvue may already have published this video, but the publish record was lost. ' +
      'Check Fanvue before posting it again: this slot will not retry on its own.';
    const { userNotices, providerFailures } = noticesFromOutcomes([
      { provider: 'fanvue', accountId: 'f1', status: 'failed', code: 'publish_unknown', requiresUser: true, notice },
    ]);
    expect(userNotices).toEqual([
      { provider: 'fanvue', accountId: 'f1', code: 'publish_unknown', requiresUser: true, notice },
    ]);
    expect(providerFailures).toEqual([
      { provider: 'fanvue', accountId: 'f1', code: 'publish_unknown', status: 'failed', requiresUser: true, notice },
    ]);
  });

  it('surfaces a parked Tumblr publish_unknown outcome as a user notice while retrying others', () => {
    const notice =
      'Tumblr may already have published this post, but the publish record was lost. ' +
      'Check Tumblr before posting it again: this slot will not retry on its own.';
    const { userNotices, providerFailures } = noticesFromOutcomes([
      { provider: 'tumblr', accountId: 'blog-1', status: 'failed', code: 'publish_unknown', requiresUser: true, notice },
      { provider: 'youtube', accountId: 'yt-1', status: 'retrying', code: 'transient', requiresUser: false, notice: '' },
    ]);
    expect(userNotices).toEqual([
      { provider: 'tumblr', accountId: 'blog-1', code: 'publish_unknown', requiresUser: true, notice },
    ]);
    expect(providerFailures).toEqual([
      expect.objectContaining({
        provider: 'tumblr',
        accountId: 'blog-1',
        code: 'publish_unknown',
        status: 'failed',
        requiresUser: true,
        notice,
      }),
    ]);
  });

  it('presents the localized Tumblr upload-limit notice while retrying and after exhaustion', () => {
    const waiting = noticesFromOutcomes([
      { provider: 'tumblr', accountId: 'blog-1', status: 'retrying', code: 'upload_limit', requiresUser: false, notice: 'raw remote' },
    ]);
    expect(waiting.userNotices).toEqual([]);
    expect(waiting.providerFailures[0]?.notice).toBe(
      'Tumblr did not publish because the account hit an upload or rate limit. This usually clears on its own.',
    );
    const exhausted = noticesFromOutcomes([
      { provider: 'tumblr', accountId: 'blog-1', status: 'failed', code: 'upload_limit', requiresUser: false, notice: 'raw remote' },
    ]);
    expect(exhausted.providerFailures[0]?.notice).toBe(
      'Tumblr did not publish because the account hit an upload or rate limit. This usually clears on its own. Automatic retries are finished; schedule the post again later.',
    );
    const presented = presentPublishRow({
      id: 'slot-tumblr',
      status: 'publishing',
      publish_outcomes: [
        { provider: 'tumblr', accountId: 'blog-1', status: 'retrying', code: 'upload_limit', requiresUser: false, notice: null },
      ],
    });
    expect(presented.providerFailures).toEqual([
      expect.objectContaining({
        provider: 'tumblr',
        accountId: 'blog-1',
        code: 'upload_limit',
        status: 'retrying',
        notice: expect.stringContaining('Tumblr did not publish'),
      }),
    ]);
  });

  it('presents a parked RC quota retry with regenerated copy, a retry time and no user action', () => {
    const retryAt = new Date(Date.now() + 25 * 60 * 60 * 1000).toISOString();
    const { userNotices, providerFailures } = noticesFromOutcomes([
      {
        provider: '3speak',
        accountId: 'projeto-europa',
        status: 'retrying',
        code: 'rc_quota',
        requiresUser: true,
        notice: 'stored sentence that must not be trusted',
        retryAt,
        detail: 'has_mana: Account: projeto-europa has 1 RC, needs 2 RC',
      },
    ]);
    expect(userNotices).toEqual([]);
    expect(providerFailures).toHaveLength(1);
    expect(providerFailures[0]).toMatchObject({
      provider: '3speak',
      accountId: 'projeto-europa',
      code: 'rc_quota',
      status: 'retrying',
      requiresUser: false,
      nextRetryAt: retryAt,
    });
    expect(providerFailures[0]?.notice).toContain('RC mana regenerates on its own');
    expect(providerFailures[0]?.notice).toContain('powering up HIVE is optional');
    expect(providerFailures[0]?.notice).toContain('Automatic retry is scheduled for');
    expect(providerFailures[0]?.notice).not.toContain('stored sentence');
    expect(providerFailures[0]?.detail).toContain('has_mana');
  });

  it('presents a finished RC quota failure as needs-the-owner with done copy and no retry time', () => {
    const { userNotices, providerFailures } = noticesFromOutcomes([
      {
        provider: '3speak',
        accountId: 'projeto-europa',
        status: 'failed',
        code: 'rc_quota',
        requiresUser: true,
        notice: 'stored sentence that must not be trusted',
        retryAt: '2026-12-20T12:00:00.000Z',
        detail: 'has_mana: Account: projeto-europa has 1 RC, needs 2 RC',
      },
    ]);
    expect(userNotices).toEqual([]);
    expect(providerFailures).toHaveLength(1);
    expect(providerFailures[0]).toMatchObject({
      provider: '3speak',
      accountId: 'projeto-europa',
      code: 'rc_quota',
      status: 'failed',
      requiresUser: true,
    });
    expect(providerFailures[0]?.notice).toContain('Automatic retries are finished');
    expect(providerFailures[0]?.notice).toContain('power up HIVE');
    expect(providerFailures[0]?.notice).not.toContain('will resume automatically');
    expect(providerFailures[0]?.notice).not.toContain('stored sentence');
    expect(providerFailures[0]?.nextRetryAt).toBeUndefined();
    expect(providerFailures[0]?.detail).toContain('has_mana');
  });

  it('forces requiresUser for publish_unknown even on legacy rows without the stored flag', () => {
    const notice = 'Fanvue may already have published this video, but the publish record was lost.';
    const { userNotices, providerFailures } = noticesFromOutcomes([
      { provider: 'fanvue', accountId: 'f1', status: 'failed', code: 'publish_unknown', requiresUser: false, notice },
    ]);
    expect(userNotices).toEqual([
      { provider: 'fanvue', accountId: 'f1', code: 'publish_unknown', requiresUser: true, notice },
    ]);
    expect(providerFailures).toEqual([
      { provider: 'fanvue', accountId: 'f1', code: 'publish_unknown', status: 'failed', requiresUser: true, notice },
    ]);
  });

  it('does not trust requiresUser on a code that is not a user code', () => {
    const { userNotices, providerFailures } = noticesFromOutcomes([
      { provider: 'youtube', accountId: 'c1', status: 'failed', code: 'publish_rejected', requiresUser: true, notice: '' },
    ]);
    expect(userNotices).toEqual([]);
    expect(providerFailures).toEqual([
      { provider: 'youtube', accountId: 'c1', code: 'publish_rejected', status: 'failed', requiresUser: false, notice: 'YouTube did not publish.' },
    ]);
  });

  it('keeps an upload limit and a content rejection as their own codes', () => {
    const upload = noticesFromOutcomes([
      {
        provider: 'youtube',
        accountId: 'c1',
        status: 'failed',
        code: 'upload_limit',
        requiresUser: false,
        notice: '',
        error: 'YouTube upload session failed (HTTP 400: uploadLimitExceeded)',
      },
    ]);
    expect(upload.userNotices).toEqual([]);
    expect(upload.providerFailures[0]).toMatchObject({
      code: 'upload_limit',
      requiresUser: true,
    });
    expect(upload.providerFailures[0]?.notice).toContain('upload or rate limit');
    expect(upload.providerFailures[0]?.notice).toContain('Automatic retries are finished');
    expect(upload.providerFailures[0]?.detail).toContain('uploadLimitExceeded');

    const content = noticesFromOutcomes([
      { provider: 'youtube', accountId: 'c1', status: 'failed', code: 'content_rejected', requiresUser: false, notice: '' },
    ]);
    expect(content.userNotices).toEqual([]);
    expect(content.providerFailures[0]).toMatchObject({ code: 'content_rejected', requiresUser: true });
    expect(content.providerFailures[0]?.notice).toContain('Only you can fix it');
  });

  it('presents a suspended account with its own sentence and forces requiresUser', () => {
    const { userNotices, providerFailures } = noticesFromOutcomes([
      { provider: 'youtube', accountId: 'c1', status: 'failed', code: 'account_suspended', requiresUser: false, notice: '' },
    ]);
    expect(userNotices[0]).toMatchObject({ code: 'account_suspended', requiresUser: true });
    expect(userNotices[0]?.notice).toBe(providerFailures[0]?.notice);
    expect(providerFailures[0]).toMatchObject({ code: 'account_suspended', requiresUser: true });
    expect(providerFailures[0]?.notice).toContain('account is suspended');
    expect(providerFailures[0]?.notice).toContain('suspension is lifted');
  });

  it('presents missing permissions with its own sentence and forces requiresUser', () => {
    const { userNotices, providerFailures } = noticesFromOutcomes([
      { provider: 'youtube', accountId: 'c1', status: 'failed', code: 'insufficient_scopes', requiresUser: false, notice: '' },
    ]);
    expect(userNotices[0]).toMatchObject({ code: 'insufficient_scopes', requiresUser: true });
    expect(userNotices[0]?.notice).toBe(providerFailures[0]?.notice);
    expect(providerFailures[0]).toMatchObject({ code: 'insufficient_scopes', requiresUser: true });
    expect(providerFailures[0]?.notice).toContain('missing permissions');
    expect(providerFailures[0]?.notice).toContain('accept every permission requested');
  });

  it('presents WordPress permission and unavailable failures with their own sentences and forces requiresUser', () => {
    for (const [code, ...phrases] of [
      ['permission_denied', 'does not have permission', 'check the account role and permissions'],
      ['provider_unavailable', 'configured site URL', 'REST API is enabled'],
    ] as const) {
      const { userNotices, providerFailures } = noticesFromOutcomes([
        { provider: 'wordpress', accountId: 'site:1', status: 'failed', code, requiresUser: false, notice: '' },
      ]);
      expect(userNotices[0]).toMatchObject({ provider: 'wordpress', code, requiresUser: true });
      expect(userNotices[0]?.notice).toBe(providerFailures[0]?.notice);
      expect(providerFailures[0]).toMatchObject({ code, requiresUser: true });
      for (const phrase of phrases) expect(providerFailures[0]?.notice).toContain(phrase);
    }
  });

  it('tells who can fix a Trial access refusal and where, and forces requiresUser', () => {
    const said = 'Apps with Trial access may not create Pins in production';
    const { userNotices, providerFailures } = noticesFromOutcomes([
      { provider: 'pinterest', accountId: 'p1', status: 'failed', code: 'provider_app_trial', detail: said },
    ]);
    expect(userNotices).toHaveLength(1);
    expect(userNotices[0]).toMatchObject({ code: 'provider_app_trial', requiresUser: true });
    expect(userNotices[0]?.notice).toContain('Standard access');
    expect(userNotices[0]?.notice).toContain('Pinterest developer portal');
    expect(providerFailures[0]).toMatchObject({ requiresUser: true, detail: said });
  });

  it('presents a non-WordPress provider_unavailable failure without site URL guidance', () => {
    const { userNotices, providerFailures } = noticesFromOutcomes([
      { provider: 'youtube', accountId: 'c1', status: 'failed', code: 'provider_unavailable', requiresUser: false, notice: '' },
    ]);
    expect(userNotices[0]).toMatchObject({ provider: 'youtube', code: 'provider_unavailable', requiresUser: true });
    expect(providerFailures[0]?.notice).toBe(
      'YouTube could not be reached. Only you can fix it: check the account connection with the provider, then retry the post.',
    );
    expect(providerFailures[0]?.notice).not.toContain('site URL');
    expect(providerFailures[0]?.notice).not.toContain('REST API');
  });

  it('keeps remote WordPress detail out of the notice and scrubs it for display', () => {
    const { userNotices, providerFailures } = noticesFromOutcomes([
      {
        provider: 'wordpress',
        accountId: 'site:1',
        status: 'failed',
        code: 'content_rejected',
        requiresUser: true,
        notice: '',
        error: 'WordPress rejected the post content.',
        detail: 'rest_invalid_param token=secret123',
      },
    ]);
    expect(userNotices).toEqual([]);
    expect(providerFailures[0]?.notice).not.toContain('rest_invalid_param');
    expect(providerFailures[0]?.detail).toContain('rest_invalid_param');
    expect(providerFailures[0]?.detail).not.toContain('secret123');
  });

  it('surfaces a retrying upload limit while the slot is still publishing', () => {
    const presented = presentPublishRow({
      id: 'slot-1',
      status: 'publishing',
      publish_outcomes: [
        {
          provider: 'youtube',
          accountId: 'c1',
          status: 'retrying',
          code: 'upload_limit',
          requiresUser: false,
          notice: null,
          error: 'YouTube upload session failed (HTTP 400: uploadLimitExceeded)',
        },
        { provider: 'bluesky', accountId: 'b1', status: 'retrying', code: 'transient', requiresUser: false, notice: null },
      ],
    });
    expect(presented.userNotices).toBeUndefined();
    expect(presented.providerFailures).toEqual([
      expect.objectContaining({ provider: 'youtube', accountId: 'c1', code: 'upload_limit', status: 'retrying', requiresUser: false }),
    ]);
    const failures = presented.providerFailures as { notice: string }[];
    expect(failures[0]?.notice).toContain('upload or rate limit');
    expect(failures[0]?.notice).not.toContain('finished');
  });

  it('lists an unavailable Mastodon endpoint as a localized provider failure that needs the user, with the scrubbed detail', () => {
    const { userNotices, providerFailures } = noticesFromOutcomes([
      {
        provider: 'mastodon',
        accountId: 'mastodon.social:1',
        status: 'failed',
        code: 'endpoint_unavailable',
        requiresUser: false,
        notice: '',
        error: 'fallback error token=sekrit123',
        detail: 'HTTP 200 text/html token=sekrit123',
      },
    ]);
    expect(userNotices).toEqual([]);
    expect(providerFailures).toEqual([
      {
        provider: 'mastodon',
        accountId: 'mastodon.social:1',
        code: 'endpoint_unavailable',
        status: 'failed',
        requiresUser: true,
        notice:
          'Mastodon did not publish because its API address is unavailable or refused publishing. ' +
          'Check the account instance URL or reconnect the account.',
        detail: 'HTTP 200 text/html token=[redacted]',
      },
    ]);
  });

  it('prefers the stored outcome detail over the error for the presented failure detail', () => {
    const { providerFailures } = noticesFromOutcomes([
      {
        provider: 'mastodon',
        accountId: 'mastodon.social:1',
        status: 'failed',
        code: 'content_rejected',
        requiresUser: true,
        notice: 'Mastodon rejected this post.',
        error: 'fallback',
        detail: 'HTTP 422 The status is too long',
      },
    ]);
    expect(providerFailures[0]?.detail).toBe('HTTP 422 The status is too long');
    const fallback = noticesFromOutcomes([
      {
        provider: 'mastodon',
        accountId: 'mastodon.social:1',
        status: 'failed',
        code: 'content_rejected',
        requiresUser: true,
        notice: 'Mastodon rejected this post.',
        error: 'HTTP 422 fallback',
        detail: '',
      },
    ]);
    expect(fallback.providerFailures[0]?.detail).toBe('HTTP 422 fallback');
  });

  it('falls back to a localized unknown-failure sentence for an unknown Mastodon code', () => {
    const { userNotices, providerFailures } = noticesFromOutcomes([
      {
        provider: 'mastodon',
        accountId: 'mastodon.social:1',
        status: 'failed',
        code: 'something_new',
        requiresUser: true,
        notice: '',
        error: 'remote english sentence',
      },
    ]);
    expect(userNotices).toEqual([]);
    expect(providerFailures[0]).toMatchObject({
      code: 'something_new',
      requiresUser: false,
      notice: 'Mastodon did not publish.',
    });
  });

  it('keys the upload-limit notice on the outcome status, not a stored waiting sentence', () => {
    const waiting = 'YouTube did not publish because the account hit an upload or rate limit. This usually clears on its own.';
    const failed = noticesFromOutcomes([
      { provider: 'youtube', accountId: 'c1', status: 'failed', code: 'upload_limit', requiresUser: false, notice: waiting },
    ]);
    expect(failed.providerFailures[0]?.notice).toContain('Automatic retries are finished');
    const retrying = noticesFromOutcomes([
      {
        provider: 'youtube',
        accountId: 'c1',
        status: 'retrying',
        code: 'upload_limit',
        requiresUser: false,
        notice: `${waiting} Automatic retries are finished; schedule the post again later.`,
      },
    ]);
    expect(retrying.providerFailures[0]?.notice).not.toContain('finished');
  });

  it('surfaces a Ghost invalid site URL as a user notice in every slot state', () => {
    const { userNotices, providerFailures } = noticesFromOutcomes([
      {
        provider: 'ghost',
        accountId: 'https://blog.example.com/ghost',
        status: 'failed',
        code: 'invalid_site_url',
        requiresUser: false,
        notice: '',
        error: 'Ghost Admin API returned HTML at https://blog.example.com/ghost/ghost/api/admin/site/',
      },
    ]);
    expect(userNotices).toEqual([
      expect.objectContaining({
        provider: 'ghost',
        code: 'invalid_site_url',
        requiresUser: true,
        notice:
          "Ghost did not publish because its saved site URL or API path does not point to the provider's API. " +
          'Reconnect Ghost with the correct Admin API URL.',
      }),
    ]);
    expect(providerFailures[0]).toMatchObject({ code: 'invalid_site_url', status: 'failed', requiresUser: true });
    expect(providerFailures[0]?.notice).toBe(userNotices[0]?.notice);
    expect(providerFailures[0]?.detail).toContain('returned HTML');
    expect(userNotices[0]?.notice).not.toContain('returned HTML');
  });

  it('surfaces a Ghost upload_limit while publishing, retrying or failed, with the remote detail only in the failure detail', () => {
    const outcome = (status: string, error = '429 rate limited: remote Ghost text') => ({
      provider: 'ghost',
      accountId: 'https://blog.example.com/ghost',
      status,
      code: 'upload_limit',
      requiresUser: false,
      notice: null,
      error,
    });
    const publishing = presentPublishRow({
      id: 'slot-ghost',
      status: 'publishing',
      publish_outcomes: [outcome('retrying')],
    });
    expect(publishing.userNotices).toBeUndefined();
    expect(publishing.providerFailures).toEqual([
      expect.objectContaining({ provider: 'ghost', code: 'upload_limit', status: 'retrying', requiresUser: false }),
    ]);
    const failures = publishing.providerFailures as Array<{ notice: string; detail?: string }>;
    expect(failures[0]?.notice).toContain('upload or rate limit');
    expect(failures[0]?.notice).not.toContain('remote Ghost text');
    expect(failures[0]?.detail).toContain('remote Ghost text');
    expect(failures[0]?.notice).not.toContain('finished');

    const failed = noticesFromOutcomes([outcome('failed')]);
    expect(failed.providerFailures[0]?.notice).toContain('Automatic retries are finished');
    expect(failed.providerFailures[0]?.detail).toContain('remote Ghost text');
    expect(failed.providerFailures[0]?.notice).not.toContain('remote Ghost text');
    expect(failed.userNotices).toEqual([]);

    const retrying = noticesFromOutcomes([outcome('retrying')]);
    expect(retrying.providerFailures[0]?.notice).not.toContain('finished');
    expect(retrying.providerFailures[0]?.detail).toContain('remote Ghost text');
  });

  it('scrubs secrets from the provider failure detail and the slot error', () => {
    const presented = presentPublishRow({
      id: 'slot-1',
      status: 'failed',
      error: 'failed token=sekrit123',
      publish_outcomes: [
        {
          provider: 'youtube',
          accountId: 'c1',
          status: 'failed',
          code: 'publish_rejected',
          requiresUser: false,
          notice: '',
          error: 'HTTP 401 Bearer abc123 token=sekrit123 api_key=key456',
        },
      ],
    });
    const failures = presented.providerFailures as { detail?: string }[];
    expect(failures[0]?.detail).not.toContain('abc123');
    expect(failures[0]?.detail).not.toContain('sekrit123');
    expect(failures[0]?.detail).not.toContain('key456');
    expect(String(presented.error)).not.toContain('sekrit123');
  });

  it('lists one published-late note per account when a slot has several videos', () => {
    const late = (video: string) => ({
      provider: 'youtube',
      accountId: 'c1',
      video,
      status: 'published',
      warnings: ['published_late'],
      notice: '',
    });
    const { providerFailures } = noticesFromOutcomes([late('v1.mp4'), late('v2.mp4')]);
    expect(providerFailures).toHaveLength(1);
    expect(providerFailures[0]).toMatchObject({ code: 'published_late', status: 'published' });
  });

  it('maps an access-lapsed outcome to its kept or removed variant', () => {
    const base = { provider: 'youtube', accountId: 'c1', status: 'failed', code: 'access_lapsed', requiresUser: true, notice: 'stored' };
    const removed = noticesFromOutcomes([{ ...base, native: { status: 'cancelled' } }]);
    expect(removed.providerFailures[0]?.code).toBe('access_lapsed_removed');
    expect(removed.providerFailures[0]?.requiresUser).toBe(true);
    const kept = noticesFromOutcomes([{ ...base, native: { status: 'out_of_sync' } }]);
    expect(kept.providerFailures[0]?.code).toBe('access_lapsed_kept');
    expect(kept.providerFailures[0]?.requiresUser).toBe(true);
  });

  it('lists a spent retry with the user-action sentence', () => {
    const { userNotices, providerFailures } = noticesFromOutcomes([
      { provider: 'youtube', accountId: 'chan-1', status: 'failed', code: 'retries_exhausted', requiresUser: false, notice: '' },
    ]);
    expect(userNotices).toEqual([
      {
        provider: 'youtube',
        accountId: 'chan-1',
        code: 'retries_exhausted',
        requiresUser: true,
        notice: 'YouTube did not publish after 3 attempts.',
      },
    ]);
    expect(providerFailures[0]?.notice).toBe('YouTube did not publish after 3 attempts.');
    expect(providerFailures[0]?.requiresUser).toBe(true);
  });

  it('ignores non-array and non-object input', () => {
    expect(noticesFromOutcomes(null)).toEqual({ userNotices: [], providerFailures: [] });
    expect(noticesFromOutcomes([null, 'x'])).toEqual({ userNotices: [], providerFailures: [] });
  });

  it('drops the raw outcomes and omits empty notice lists', () => {
    expect(presentPublishRow({ id: 'slot-1', status: 'published', publish_outcomes: [] })).toEqual({
      id: 'slot-1',
      status: 'published',
    });
  });
});

describe('providerLabel', () => {
  it('uses the shared provider labels and falls back to the raw name', () => {
    expect(providerLabel('linkedin')).toBe('LinkedIn');
    expect(providerLabel('mastodon')).toBe('Mastodon');
    expect(providerLabel('tumblr')).toBe('Tumblr');
    expect(providerLabel('unknown-network')).toBe('unknown-network');
  });
});

describe('mergeBySlotAt', () => {
  it('sorts both lists by slot_at and caps the result', () => {
    const merged = mergeBySlotAt(
      [{ id: 'p', slot_at: '2026-09-24T10:00:00Z' }],
      [{ id: 'a', slot_at: '2026-09-24T09:00:00Z' }, { id: 'b', slot_at: '2026-09-24T11:00:00Z' }],
      2,
    );
    expect(merged.map((row) => row.id)).toEqual(['a', 'p']);
  });
});

describe('USER_NOTICE_OUTCOME_FILTER', () => {
  it('is a JSON array so postgrest sends a jsonb containment, not a {} array literal', () => {
    expect(USER_NOTICE_OUTCOME_FILTER).toBe('[{"requiresUser":true}]');
  });

  it('keeps an upload limit visible beside the user notices, retrying or exhausted', () => {
    expect(PUBLISHING_OUTCOME_OR_FILTER).toBe(
      'publish_outcomes.cs.[{"requiresUser":true}],publish_outcomes.cs.[{"code":"upload_limit"}],publish_outcomes.cs.[{"code":"rc_quota"}]',
    );
  });
});

describe('upload session URIs in publish results', () => {
  const uri = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=SECRET2';

  it('never returns one in a notice or the slot error', () => {
    const presented = presentPublishRow({
      id: 's1',
      error: `upload to ${uri} timed out`,
      publish_outcomes: [
        { provider: 'youtube', accountId: 'y1', status: 'failed', code: 'upload_failed', notice: `PUT ${uri} failed`, session: { uri } },
      ],
    });
    const text = JSON.stringify(presented);
    expect(text).not.toContain('SECRET2');
    expect(text).not.toContain('publish_outcomes');
    expect(presented.error).toBe('upload to [upload-url] timed out');
  });
});

describe('scheduled retry warning', () => {
  const now = new Date('2026-12-20T21:45:00.000Z');

  it('warns when a day retry parks the slot for 24 hours', () => {
    const retryAt = '2026-12-21T21:32:30.000Z';
    const presented = presentPublishRow(
      {
        id: 's-day',
        status: 'publishing',
        publish_not_before: retryAt,
        publish_outcomes: [
          {
            provider: '3speak',
            accountId: 'checkthefillings',
            status: 'retrying',
            code: 'transient',
            attempts: 2,
            dayRetryUsed: true,
            retryAt,
            notice: null,
          },
        ],
      },
      now,
    );
    expect(presented.nextRetryAt).toBe(retryAt);
    expect(presented.retryNotice).toContain(retryAt);
    expect(presented.retryNotice).toContain('24 hours');
    const failures = presented.providerFailures as Array<Record<string, unknown>>;
    expect(failures).toHaveLength(1);
    expect(failures[0].status).toBe('retrying');
    expect(failures[0].nextRetryAt).toBe(retryAt);
    expect(String(failures[0].notice)).toContain(retryAt);
  });

  it('warns when an upload-limit retry is scheduled 6 hours out', () => {
    const retryAt = '2026-12-21T03:45:00.000Z';
    const presented = presentPublishRow(
      {
        id: 's-limit',
        status: 'publishing',
        publish_outcomes: [
          {
            provider: 'youtube',
            accountId: 'y1',
            status: 'retrying',
            code: 'upload_limit',
            attempts: 1,
            retryAt,
          },
        ],
      },
      now,
    );
    expect(presented.nextRetryAt).toBe(retryAt);
    expect(presented.retryNotice).toContain('6 hours');
    const failures = presented.providerFailures as Array<Record<string, unknown>>;
    expect(failures[0].nextRetryAt).toBe(retryAt);
    expect(String(failures[0].notice)).toContain(retryAt);
  });

  it('adds no retry warning to published or terminally failed slots', () => {
    const published = presentPublishRow(
      {
        id: 's-ok',
        status: 'published',
        publish_outcomes: [{ provider: 'youtube', accountId: 'y1', status: 'published', code: null, retryAt: null }],
      },
      now,
    );
    expect(published.nextRetryAt).toBeUndefined();
    expect(published.retryNotice).toBeUndefined();
    const failed = presentPublishRow(
      {
        id: 's-failed',
        status: 'failed',
        publish_outcomes: [
          { provider: 'youtube', accountId: 'y1', status: 'failed', code: 'retries_exhausted', retryAt: null },
        ],
      },
      now,
    );
    expect(failed.nextRetryAt).toBeUndefined();
    expect(failed.retryNotice).toBeUndefined();
  });

  it('exposes a near retry time without the far-out warning', () => {
    const retryAt = '2026-12-20T21:47:00.000Z';
    const presented = presentPublishRow(
      {
        id: 's-near',
        status: 'publishing',
        publish_outcomes: [
          { provider: 'youtube', accountId: 'y1', status: 'retrying', code: 'transient', attempts: 1, retryAt },
        ],
      },
      now,
    );
    expect(presented.nextRetryAt).toBe(retryAt);
    expect(presented.retryNotice).toBeUndefined();
  });
});
