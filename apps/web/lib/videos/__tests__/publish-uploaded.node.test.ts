import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/upload/handlers', () => ({
  handleYoutubeUpload: vi.fn(),
  handleInstagramUpload: vi.fn(),
}));
vi.mock('@/lib/upload/bluesky-handler', () => ({ handleBlueskyUpload: vi.fn() }));
vi.mock('@/lib/upload/facebook-handler', () => ({ handleFacebookUpload: vi.fn() }));
vi.mock('@/lib/upload/fanvue-handler', () => ({ handleFanvueUpload: vi.fn() }));
vi.mock('@/lib/upload/linkedin-handler', () => ({ handleLinkedinUpload: vi.fn() }));
vi.mock('@/lib/upload/pinterest-handler', () => ({ handlePinterestUpload: vi.fn() }));
vi.mock('@/lib/upload/threads-handler', () => ({ handleThreadsUpload: vi.fn() }));
vi.mock('@/lib/upload/threespeak-handler', () => ({ handleThreespeakUpload: vi.fn() }));
vi.mock('@/lib/upload/telegram-handler', () => ({ handleTelegramUpload: vi.fn() }));
vi.mock('@/lib/upload/tumblr-handler', () => ({ handleTumblrUpload: vi.fn() }));
vi.mock('@/lib/upload/ghost-handler', () => ({ handleGhostUpload: vi.fn() }));
vi.mock('@/lib/upload/wordpress-handler', () => ({ handleWordpressUpload: vi.fn() }));
vi.mock('@/lib/upload/blogger-handler', () => ({ handleBloggerUpload: vi.fn() }));
vi.mock('@/lib/upload/devto-handler', () => ({ handleDevtoUpload: vi.fn() }));
vi.mock('@/lib/upload/mastodon-handler', () => ({ handleMastodonUpload: vi.fn() }));
vi.mock('@/lib/upload/hashnode-handler', () => ({ handleHashnodeUpload: vi.fn() }));

import { ValidationError } from '@/lib/errors';
import { handleBlueskyUpload } from '@/lib/upload/bluesky-handler';
import { handleInstagramUpload, handleYoutubeUpload } from '@/lib/upload/handlers';
import { handleFacebookUpload } from '@/lib/upload/facebook-handler';
import { handleFanvueUpload } from '@/lib/upload/fanvue-handler';
import { handleLinkedinUpload } from '@/lib/upload/linkedin-handler';
import { handlePinterestUpload } from '@/lib/upload/pinterest-handler';
import { handleTelegramUpload } from '@/lib/upload/telegram-handler';
import { handleTumblrUpload } from '@/lib/upload/tumblr-handler';
import { handleGhostUpload } from '@/lib/upload/ghost-handler';
import { handleWordpressUpload } from '@/lib/upload/wordpress-handler';
import { handleBloggerUpload } from '@/lib/upload/blogger-handler';
import { handleDevtoUpload } from '@/lib/upload/devto-handler';
import { handleMastodonUpload } from '@/lib/upload/mastodon-handler';
import { handleHashnodeUpload } from '@/lib/upload/hashnode-handler';
import { handleThreadsUpload } from '@/lib/upload/threads-handler';
import { handleThreespeakUpload } from '@/lib/upload/threespeak-handler';
import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/providers/registry';
import {
  PUBLISH_ACCOUNT_ID_MAX_LENGTH,
  PUBLISH_ACCOUNT_IDS_MAX,
  PUBLISH_BOARD_ID_MAX_LENGTH,
  PUBLISH_CAPTION_MAX_LENGTH,
  PUBLISH_DESCRIPTION_MAX_LENGTH,
  PUBLISH_PRIVACY_STATUS_MAX_LENGTH,
  PUBLISH_TAGS_MAX_COUNT,
  PUBLISH_TAGS_MAX_TOTAL_LENGTH,
  PUBLISH_TITLE_MAX_LENGTH,
  publishTagsTotalLength,
} from '@/lib/contracts/publish-limits';
import { dispatchPublish, parsePublishBody } from '../publish-uploaded';

const UPLOAD_ID = '11111111-1111-4111-8111-111111111111';
const PERSONA_ID = '33333333-3333-4333-8333-333333333333';
const USER = 'user-uuid-1';

function tagsAtTotalLengthLimit(): string[] {
  const commas = PUBLISH_TAGS_MAX_COUNT - 1;
  const lastTagLength = PUBLISH_TAGS_MAX_TOTAL_LENGTH - commas * 2;
  return [...Array.from({ length: commas }, () => 'a'), 'b'.repeat(lastTagLength)];
}

function accountIdsAtLimit(): string[] {
  return Array.from(
    { length: PUBLISH_ACCOUNT_IDS_MAX },
    (_, index) => `${'a'.repeat(PUBLISH_ACCOUNT_ID_MAX_LENGTH - 3)}${String(index).padStart(3, '0')}`,
  );
}

const HANDLER_BY_PROVIDER = {
  youtube: handleYoutubeUpload,
  instagram: handleInstagramUpload,
  bluesky: handleBlueskyUpload,
  linkedin: handleLinkedinUpload,
  threads: handleThreadsUpload,
  facebook: handleFacebookUpload,
  pinterest: handlePinterestUpload,
  fanvue: handleFanvueUpload,
  '3speak': handleThreespeakUpload,
  telegram: handleTelegramUpload,
  tumblr: handleTumblrUpload,
  ghost: handleGhostUpload,
  wordpress: handleWordpressUpload,
  blogger: handleBloggerUpload,
  devto: handleDevtoUpload,
  mastodon: handleMastodonUpload,
  hashnode: handleHashnodeUpload,
} as const satisfies Record<SocialProvider, unknown>;

beforeEach(() => {
  for (const handler of Object.values(HANDLER_BY_PROVIDER)) {
    vi.mocked(handler).mockReset();
  }
});

describe('parsePublishBody', () => {
  it('accepts a complete youtube publish', () => {
    const input = parsePublishBody({
      personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio',
      provider: 'youtube',
      accountIds: ['chan-1'],
      title: 'T',
      description: 'D',
      tags: ['a'],
      privacyStatus: 'public',
    });
    expect(input.provider).toBe('youtube');
    expect(input.accountIds).toEqual(['chan-1']);
  });

  it('rejects a non-uuid uploadId, unknown provider and empty accounts', () => {
    expect(() => parsePublishBody({ personaId: PERSONA_ID, firstComment: 'Link in bio', uploadId: '/etc/passwd', provider: 'youtube', accountIds: ['x'] })).toThrow(ValidationError);
    expect(() => parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'tiktok', accountIds: ['x'] })).toThrow(ValidationError);
    expect(() => parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'instagram', accountIds: [], caption: 'c' })).toThrow(ValidationError);
  });

  it('enforces provider-specific required fields', () => {
    expect(() => parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'youtube', accountIds: ['x'], title: 'T', description: 'D' })).toThrow(/tags/);
    expect(() => parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'instagram', accountIds: ['x'] })).toThrow(/Caption/);
    expect(parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'pinterest', accountIds: ['x'], caption: 'c' }).boardId).toBeUndefined();
    expect(
      parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'pinterest', accountIds: ['x'], caption: 'c', boardId: 'b1' }).boardId,
    ).toBe('b1');
  });

  it('keeps a trimmed first comment and rejects a blank or missing one on a comment network', () => {
    const base = { personaId: PERSONA_ID, uploadId: UPLOAD_ID, provider: 'instagram', accountIds: ['ig-1'], caption: 'c' };
    expect(parsePublishBody({ ...base, firstComment: '  Link in bio ' }).firstComment).toBe('Link in bio');
    expect(() => parsePublishBody({ ...base, firstComment: '   ' })).toThrow(/firstComment/);
    expect(() => parsePublishBody(base)).toThrow(/firstComment/);
  });

  it('rejects a missing, blank or non-UUID personaId naming personaId', () => {
    const base = { personaId: PERSONA_ID, uploadId: UPLOAD_ID, provider: 'pinterest', accountIds: ['x'], caption: 'c', boardId: 'b' };
    for (const personaId of [undefined, '   ', 'not-a-uuid']) {
      expect(() => parsePublishBody({ ...base, personaId })).toThrow(/personaId/);
    }
    expect(parsePublishBody({ ...base, personaId: PERSONA_ID }).personaId).toBe(PERSONA_ID);
  });

  it('rejects an over-length or non-string first comment', () => {
    const base = { personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'instagram', accountIds: ['ig-1'], caption: 'c' };
    expect(() => parsePublishBody({ ...base, firstComment: 'x'.repeat(1001) })).toThrow(/firstComment/);
    expect(() => parsePublishBody({ ...base, firstComment: 3 })).toThrow(/firstComment/);
  });

  it('rejects an over-length title, description, tags, caption, privacyStatus, boardId and account list and accepts the limits', () => {
    const youtube = {
      personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'youtube', accountIds: ['chan-1'],
      title: 'T', description: 'D', tags: ['a'], privacyStatus: 'public',
    };
    expect(() => parsePublishBody({ ...youtube, title: 't'.repeat(PUBLISH_TITLE_MAX_LENGTH + 1) })).toThrow(
      new RegExp(`title must be at most ${PUBLISH_TITLE_MAX_LENGTH} characters`),
    );
    expect(parsePublishBody({ ...youtube, title: 't'.repeat(PUBLISH_TITLE_MAX_LENGTH) }).title).toHaveLength(PUBLISH_TITLE_MAX_LENGTH);
    expect(() => parsePublishBody({ ...youtube, description: 'd'.repeat(PUBLISH_DESCRIPTION_MAX_LENGTH + 1) })).toThrow(
      new RegExp(`description must be at most ${PUBLISH_DESCRIPTION_MAX_LENGTH} characters`),
    );
    expect(parsePublishBody({ ...youtube, description: 'd'.repeat(PUBLISH_DESCRIPTION_MAX_LENGTH) }).description).toHaveLength(PUBLISH_DESCRIPTION_MAX_LENGTH);
    expect(() => parsePublishBody({ ...youtube, tags: Array.from({ length: PUBLISH_TAGS_MAX_COUNT + 1 }, () => 'a') })).toThrow(
      new RegExp(`tags accepts at most ${PUBLISH_TAGS_MAX_COUNT} tags`),
    );
    expect(() => parsePublishBody({ ...youtube, tags: ['x'.repeat(PUBLISH_TAGS_MAX_TOTAL_LENGTH + 1)] })).toThrow(
      new RegExp(`tags must be at most ${PUBLISH_TAGS_MAX_TOTAL_LENGTH} characters in total`),
    );
    const tagsAtLimit = tagsAtTotalLengthLimit();
    expect(publishTagsTotalLength(tagsAtLimit)).toBe(PUBLISH_TAGS_MAX_TOTAL_LENGTH);
    expect(parsePublishBody({ ...youtube, tags: tagsAtLimit }).tags).toHaveLength(PUBLISH_TAGS_MAX_COUNT);

    const instagram = {
      personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'instagram', accountIds: ['ig-1'], caption: 'c',
    };
    expect(() => parsePublishBody({ ...instagram, caption: 'c'.repeat(PUBLISH_CAPTION_MAX_LENGTH + 1) })).toThrow(
      new RegExp(`caption must be at most ${PUBLISH_CAPTION_MAX_LENGTH} characters`),
    );
    expect(parsePublishBody({ ...instagram, caption: 'c'.repeat(PUBLISH_CAPTION_MAX_LENGTH) }).caption).toHaveLength(PUBLISH_CAPTION_MAX_LENGTH);
    expect(() => parsePublishBody({ ...instagram, privacyStatus: 'p'.repeat(PUBLISH_PRIVACY_STATUS_MAX_LENGTH + 1) })).toThrow(
      new RegExp(`privacyStatus must be at most ${PUBLISH_PRIVACY_STATUS_MAX_LENGTH} characters`),
    );
    expect(parsePublishBody({ ...instagram, privacyStatus: 'p'.repeat(PUBLISH_PRIVACY_STATUS_MAX_LENGTH) }).privacyStatus).toHaveLength(PUBLISH_PRIVACY_STATUS_MAX_LENGTH);

    const pinterest = {
      personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'pinterest', accountIds: ['pin-1'], caption: 'c', boardId: 'b',
    };
    expect(() => parsePublishBody({ ...pinterest, boardId: 'b'.repeat(PUBLISH_BOARD_ID_MAX_LENGTH + 1) })).toThrow(
      new RegExp(`boardId must be at most ${PUBLISH_BOARD_ID_MAX_LENGTH} characters`),
    );
    expect(parsePublishBody({ ...pinterest, boardId: 'b'.repeat(PUBLISH_BOARD_ID_MAX_LENGTH) }).boardId).toHaveLength(PUBLISH_BOARD_ID_MAX_LENGTH);

    const limitAccountIds = accountIdsAtLimit();
    expect(limitAccountIds.every((id) => id.length === PUBLISH_ACCOUNT_ID_MAX_LENGTH)).toBe(true);
    expect(parsePublishBody({ ...instagram, accountIds: limitAccountIds }).accountIds).toHaveLength(PUBLISH_ACCOUNT_IDS_MAX);
    expect(() => parsePublishBody({ ...instagram, accountIds: [...limitAccountIds, 'extra'] })).toThrow(
      new RegExp(`accountIds accepts at most ${PUBLISH_ACCOUNT_IDS_MAX} accounts`),
    );
    expect(() => parsePublishBody({ ...instagram, accountIds: ['a'.repeat(PUBLISH_ACCOUNT_ID_MAX_LENGTH + 1)] })).toThrow(
      new RegExp(`accountIds entries must be at most ${PUBLISH_ACCOUNT_ID_MAX_LENGTH} characters`),
    );
    expect(parsePublishBody({ ...instagram, accountIds: ['a'.repeat(PUBLISH_ACCOUNT_ID_MAX_LENGTH)] }).accountIds).toEqual([
      'a'.repeat(PUBLISH_ACCOUNT_ID_MAX_LENGTH),
    ]);
    expect(() => parsePublishBody({ ...instagram, accountIds: ['ig-1', ' ig-1 '] })).toThrow(
      /accountIds must not repeat an account id/,
    );
  });

  it('rejects a non-object body, non-string fields and blank provider gaps', () => {
    expect(() => parsePublishBody(null)).toThrow(ValidationError);
    expect(() => parsePublishBody([])).toThrow(ValidationError);
    expect(() =>
      parsePublishBody({
        personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio',
        provider: 'youtube',
        accountIds: ['x'],
        title: 1,
        description: 'D',
        tags: ['a'],
        privacyStatus: 'public',
      }),
    ).toThrow(/title must be a string/);
    expect(() =>
      parsePublishBody({
        personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio',
        provider: 'youtube',
        accountIds: ['x'],
        title: 'T',
        description: 'D',
        tags: 'a',
        privacyStatus: 'public',
      }),
    ).toThrow(/tags/);
    expect(() =>
      parsePublishBody({
        personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio',
        provider: 'youtube',
        accountIds: ['x'],
        title: 'T',
        description: 'D',
        tags: [1],
        privacyStatus: 'public',
      }),
    ).toThrow(/tags/);
    expect(() =>
      parsePublishBody({
        personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio',
        provider: 'youtube',
        accountIds: ['x'],
        description: 'D',
        tags: ['a'],
        privacyStatus: 'public',
      }),
    ).toThrow(/title/);
    expect(() =>
      parsePublishBody({
        personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio',
        provider: 'youtube',
        accountIds: ['x'],
        title: '   ',
        description: 'D',
        tags: ['a'],
        privacyStatus: 'public',
      }),
    ).toThrow(/title/);
    expect(() =>
      parsePublishBody({
        personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio',
        provider: 'youtube',
        accountIds: ['x'],
        title: 'T',
        tags: ['a'],
        privacyStatus: 'public',
      }),
    ).toThrow(/description/);
    expect(() =>
      parsePublishBody({
        personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio',
        provider: 'youtube',
        accountIds: ['x'],
        title: 'T',
        description: '   ',
        tags: ['a'],
        privacyStatus: 'public',
      }),
    ).toThrow(/description/);
    expect(() =>
      parsePublishBody({
        personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio',
        provider: 'youtube',
        accountIds: ['x'],
        title: 'T',
        description: 'D',
        tags: [],
        privacyStatus: 'public',
      }),
    ).toThrow(/tags/);
    expect(() =>
      parsePublishBody({
        personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio',
        provider: 'youtube',
        accountIds: ['x'],
        title: 'T',
        description: 'D',
        tags: ['a'],
      }),
    ).toThrow(/privacy/);
    expect(() =>
      parsePublishBody({
        personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio',
        provider: 'youtube',
        accountIds: ['x'],
        title: 'T',
        description: 'D',
        tags: ['a'],
        privacyStatus: 'friends',
      }),
    ).toThrow(/privacy/);
    const longest = { personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: '3speak', accountIds: ['x'] };
    expect(parsePublishBody({ ...longest, caption: 'c'.repeat(5000) }).caption).toHaveLength(5000);
    expect(() => parsePublishBody({ ...longest, caption: 'c'.repeat(5001) })).toThrow('caption must be at most 5000 characters.');
    expect(() => parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'instagram', accountIds: ['x'], caption: '   ' })).toThrow(
      /Caption/,
    );
    expect(() =>
      parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'pinterest', accountIds: ['x'], boardId: '   ', caption: 'c' }),
    ).toThrow(/boardId/);
    expect(() => parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'pinterest', accountIds: ['x'], boardId: 'b' })).toThrow(
      /description or caption/,
    );
    expect(() =>
      parsePublishBody({
        personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio',
        provider: 'pinterest',
        accountIds: ['x'],
        boardId: 'b',
        description: '   ',
        caption: '   ',
      }),
    ).toThrow(/description or caption/);
    expect(() => parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'fanvue', accountIds: ['x'], title: 'T' })).toThrow(
      /description/,
    );
    expect(() => parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'ghost', accountIds: ['https://blog.example.com/ghost'], description: 'D' })).toThrow(
      /title/,
    );
    expect(() => parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'ghost', accountIds: ['https://blog.example.com/ghost'], title: 'T' })).toThrow(
      /description/,
    );
    expect(
      parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'ghost', accountIds: ['https://blog.example.com/ghost'], title: 'T', description: 'D' }).provider,
    ).toBe('ghost');
    expect(() => parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'instagram', accountIds: ['   '], caption: 'c' })).toThrow(
      /account/,
    );
    expect(
      parsePublishBody({
        personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio',
        provider: 'pinterest',
        accountIds: ['  x  '],
        boardId: 'b',
        description: 'D',
      }).accountIds,
    ).toEqual(['x']);
    expect(
      parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'fanvue', accountIds: ['x'], title: 'T', description: 'D' }).provider,
    ).toBe('fanvue');
    expect(
      parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'instagram', accountIds: ['x'], caption: 'hello' }).caption,
    ).toBe('hello');
    expect(
      parsePublishBody({ personaId: PERSONA_ID, uploadId: UPLOAD_ID, firstComment: 'Link in bio', provider: 'bluesky', accountIds: ['did'], caption: 'hello' }).provider,
    ).toBe('bluesky');
  });
});

describe('dispatchPublish', () => {
  const form = (): FormData => new FormData();

  it('copies handler ids and drops fields of the wrong type', async () => {
    vi.mocked(handleInstagramUpload).mockResolvedValueOnce({
      success: true,
      logId: 'handler-log',
      results: [
        { accountId: 'ig-1', success: true, videoId: 'v', videoUrl: 'https://v.example/v', postId: 'p', mediaId: 'm', permalink: 'https://v.example/p', error: 'e' },
        { accountId: 'ig-2', success: false, videoId: 1, videoUrl: null, postId: false, mediaId: {}, permalink: 0, error: 5 },
      ],
    } as never);
    const result = await dispatchPublish('instagram', form(), USER, 'log-caller', 10);
    expect(result).toEqual({
      success: true,
      provider: 'instagram',
      logId: 'handler-log',
      results: [
        { accountId: 'ig-1', success: true, videoId: 'v', videoUrl: 'https://v.example/v', postId: 'p', mediaId: 'm', permalink: 'https://v.example/p', error: 'e' },
        { accountId: 'ig-2', success: false },
      ],
    });
    expect(vi.mocked(handleInstagramUpload).mock.calls[0]?.slice(1)).toEqual([USER, 'log-caller', 10, undefined, undefined]);
  });

  it('rejects a malformed handler response and a malformed account result', async () => {
    const publish = (): Promise<unknown> => dispatchPublish('instagram', form(), USER, 'log-1', 1);
    vi.mocked(handleInstagramUpload).mockResolvedValueOnce(null as never);
    await expect(publish()).rejects.toThrow(/malformed response/);
    vi.mocked(handleInstagramUpload).mockResolvedValueOnce({ results: 'no' } as never);
    await expect(publish()).rejects.toThrow(/malformed response/);
    vi.mocked(handleInstagramUpload).mockResolvedValueOnce({ results: [null] } as never);
    await expect(publish()).rejects.toThrow(/malformed account/);
    vi.mocked(handleInstagramUpload).mockResolvedValueOnce({ results: [{ accountId: 1, success: true }] } as never);
    await expect(publish()).rejects.toThrow(/malformed account/);
    vi.mocked(handleInstagramUpload).mockResolvedValueOnce({ results: [{ accountId: 'a', success: 'yes' }] } as never);
    await expect(publish()).rejects.toThrow(/malformed account/);
  });

  it('treats a non-true success flag as failure and keeps the caller log id', async () => {
    vi.mocked(handleInstagramUpload).mockResolvedValueOnce({ success: false, results: [] } as never);
    const failed = await dispatchPublish('instagram', form(), USER, 'log-caller', 1);
    expect(failed).toEqual({ success: false, provider: 'instagram', results: [], logId: 'log-caller' });
    vi.mocked(handleInstagramUpload).mockResolvedValueOnce({ success: 'true', results: [], logId: 4 } as never);
    const untyped = await dispatchPublish('instagram', form(), USER, 'log-caller', 1);
    expect(untyped.success).toBe(false);
    expect(untyped.logId).toBe('log-caller');
  });

  it('dispatches every provider through its own handler', async () => {
    for (const provider of SOCIAL_PROVIDERS) {
      vi.mocked(HANDLER_BY_PROVIDER[provider]).mockResolvedValueOnce({ success: true, results: [{ accountId: 'a', success: true }] } as never);
      const result = await dispatchPublish(provider, form(), USER, 'log-1', 1);
      expect(result.provider).toBe(provider);
      expect(result.success).toBe(true);
      expect(vi.mocked(HANDLER_BY_PROVIDER[provider])).toHaveBeenCalledTimes(1);
    }
  });

  it('preserves Dev.to errorCode and retryAfterSeconds and drops values of the wrong type', async () => {
    vi.mocked(handleDevtoUpload).mockResolvedValueOnce({
      success: false,
      logId: 'devto-log',
      results: [
        { accountId: '42', success: false, error: 'Dev.to rate limit reached.', errorCode: 'upload_limit', retryAfterSeconds: 30 },
        { accountId: '43', success: false, error: 'bad shape', errorCode: 7, retryAfterSeconds: '30' },
        { accountId: '44', success: false, error: 'ambiguous', errorCode: 'publish_unknown', retryAfterSeconds: Number.NaN },
      ],
    } as never);

    const result = await dispatchPublish('devto', form(), USER, 'log-caller', 10);

    expect(result).toEqual({
      success: false,
      provider: 'devto',
      logId: 'devto-log',
      results: [
        { accountId: '42', success: false, error: 'Dev.to rate limit reached.', errorCode: 'upload_limit', retryAfterSeconds: 30 },
        { accountId: '43', success: false, error: 'bad shape' },
        { accountId: '44', success: false, error: 'ambiguous', errorCode: 'publish_unknown' },
      ],
    });
  });

  it('keeps the first comment warning codes of the handler answer and drops unknown ones', async () => {
    vi.mocked(handleInstagramUpload).mockResolvedValueOnce({
      success: true,
      results: [{ accountId: 'ig-1', success: true, postId: 'p', warnings: ['FIRST_COMMENT_FAILED', 'made-up'] }],
    } as never);
    const published = await dispatchPublish('instagram', form(), USER, 'log-1', 1);
    expect(published.results[0]?.warnings).toEqual(['FIRST_COMMENT_FAILED']);
  });

  it('keeps a valid retryAfterSeconds and drops invalid ones', async () => {
    vi.mocked(handleInstagramUpload).mockResolvedValueOnce({
      success: false,
      results: [
        { accountId: 'ig-1', success: false, error: 'slow down', errorCode: 'upload_limit', retryAfterSeconds: 120 },
        { accountId: 'ig-2', success: false, error: 'bad', retryAfterSeconds: -1 },
        { accountId: 'ig-3', success: false, error: 'bad', retryAfterSeconds: Number.NaN },
        { accountId: 'ig-4', success: false, error: 'bad', retryAfterSeconds: '120' },
      ],
    } as never);
    const result = await dispatchPublish('instagram', form(), USER, 'log-1', 1);
    expect(result.results[0]?.retryAfterSeconds).toBe(120);
    expect(result.results[1]).not.toHaveProperty('retryAfterSeconds');
    expect(result.results[2]).not.toHaveProperty('retryAfterSeconds');
    expect(result.results[3]).not.toHaveProperty('retryAfterSeconds');
  });

  it('keeps a positive Retry-After and drops unusable values from the normalized answer', async () => {
    vi.mocked(handleGhostUpload).mockResolvedValueOnce({
      success: false,
      results: [
        { accountId: 'site-1', success: false, error: 'slow down', errorCode: 'upload_limit', retryAfterSeconds: 120 },
        { accountId: 'site-2', success: false, error: 'slow down', errorCode: 'upload_limit', retryAfterSeconds: 0 },
        { accountId: 'site-3', success: false, error: 'slow down', errorCode: 'upload_limit', retryAfterSeconds: '45' },
      ],
    } as never);
    const result = await dispatchPublish('ghost', form(), USER, 'log-1', 1);
    expect(result.results).toEqual([
      { accountId: 'site-1', success: false, error: 'slow down', errorCode: 'upload_limit', retryAfterSeconds: 120 },
      { accountId: 'site-2', success: false, error: 'slow down', errorCode: 'upload_limit' },
      { accountId: 'site-3', success: false, error: 'slow down', errorCode: 'upload_limit' },
    ]);
  });

  it('keeps the Ghost error code and pending remote state in the normalized answer', async () => {
    const pendingRemote = {
      id: 'post-1',
      checks: 1,
      firstCheckAt: '2026-12-20T12:00:00.000Z',
    };
    vi.mocked(handleGhostUpload).mockResolvedValueOnce({
      success: false,
      results: [
        { accountId: 'site-1', success: false, error: 'Ghost post creation outcome is unknown.', errorCode: 'publish_unknown' },
        { accountId: 'site-2', success: false, error: 'processing', errorCode: 'publish_processing', pendingRemote },
        { accountId: 'site-3', success: false, error: 'bad', errorCode: 42, pendingRemote: { id: '' } },
      ],
    } as never);
    const result = await dispatchPublish('ghost', form(), USER, 'log-1', 1);
    expect(result).toEqual({
      success: false,
      provider: 'ghost',
      logId: 'log-1',
      results: [
        { accountId: 'site-1', success: false, error: 'Ghost post creation outcome is unknown.', errorCode: 'publish_unknown' },
        { accountId: 'site-2', success: false, error: 'processing', errorCode: 'publish_processing', pendingRemote },
        { accountId: 'site-3', success: false, error: 'bad' },
      ],
    });
  });
});
