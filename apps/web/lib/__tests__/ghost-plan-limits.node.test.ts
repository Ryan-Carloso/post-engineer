import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('server-only', () => ({}));

import {
  ACCOUNT_PROVIDERS,
  DIRECT_CONNECT_PROVIDERS,
  IMAGE_PROVIDERS,
  PUBLISH_ACCOUNT_FIELDS,
  SCHEDULE_ACCOUNT_COLUMNS,
  SOCIAL_PROVIDERS,
  TITLE_PROVIDERS,
  isTitleProvider,
  providerAcceptsMedia,
  providerRejectsVideo,
  type SocialProvider,
} from '@/lib/contracts/providers';
import { PublishPlanError, buildProviderPlan } from '@/lib/publisher/plan';
import {
  loadAccountLimits,
  parseAccountLimitMetadata,
  type AccountLimitMap,
} from '@/lib/publisher/account-limits';
import {
  validateRequiredPublishFields,
  validateStoredPublishSlot,
} from '@/lib/publisher/required-fields';
import { makeSchedule, emptyAccountIds } from '@/lib/publisher/__tests__/helpers';
import { validatePublishExistingPlan } from '@/app/api/media/publish-existing/plan-validation';
import { buildExistingMediaForm } from '@/app/api/media/publish-existing/publish-form';
import { imageProvidersIssue } from '@/app/api/media/publish-existing/schema';
import { VideoUploadError, assertUploadFitsProviders, type VideoUploadRow } from '@/lib/videos/signed-upload';
import { providersForMedia } from '@/lib/post-composer/compose';

const GHOST_A = 'https://blog.example.com/ghost';
const GHOST_B = 'https://other.example.com/blog/ghost';

function scheduleForGhost(accountIds: string[] = [GHOST_A]) {
  return makeSchedule({
    providers: ['ghost'],
    accountIds: { ...emptyAccountIds(), ghost: accountIds },
  });
}

function field(plan: ReturnType<typeof buildProviderPlan>, name: string): string | undefined {
  return plan.fields.find(([key]) => key === name)?.[1];
}

describe('Ghost media and title capability contract', () => {
  it('declares Ghost as image-only and wires the provider lists', () => {
    expect(providerAcceptsMedia('ghost', 'image')).toBe(true);
    expect(providerAcceptsMedia('ghost', 'video')).toBe(false);
    expect(providerRejectsVideo('ghost')).toBe(true);
    expect(providerRejectsVideo('youtube')).toBe(false);
    expect(providerRejectsVideo('instagram')).toBe(false);
    expect(providerRejectsVideo('not-a-provider')).toBe(false);
    expect(IMAGE_PROVIDERS).toContain('ghost');
    expect(TITLE_PROVIDERS).toContain('ghost');
    expect(isTitleProvider('ghost')).toBe(true);
    expect(PUBLISH_ACCOUNT_FIELDS.ghost).toBe('ghostAccountIds');
    expect(SCHEDULE_ACCOUNT_COLUMNS.ghost).toBe('ghost_account_ids');
    expect(DIRECT_CONNECT_PROVIDERS).toContain('ghost');
    expect(SOCIAL_PROVIDERS).toContain('ghost');
    expect(ACCOUNT_PROVIDERS).toContain('ghost');
  });

  it('offers Ghost for image posts only in the composer', () => {
    expect(providersForMedia('image')).toContain('ghost');
    expect(providersForMedia('video')).not.toContain('ghost');
  });

  it('accepts Ghost for images and rejects video uploads at entry', () => {
    expect(imageProvidersIssue(['ghost'])).toBeNull();
    expect(imageProvidersIssue(['youtube'])?.message).toContain('youtube takes video');
    expect(imageProvidersIssue(['youtube'])?.message).toContain('ghost');

    const imageRow = { detected_content_type: 'image/jpeg' } as VideoUploadRow;
    const videoRow = { detected_content_type: 'video/mp4' } as VideoUploadRow;
    expect(() => assertUploadFitsProviders(imageRow, ['ghost'])).not.toThrow();
    expect(() => assertUploadFitsProviders(videoRow, ['youtube'])).not.toThrow();
    expect(() => assertUploadFitsProviders(imageRow, ['youtube'])).toThrowError(VideoUploadError);
    expect(() => assertUploadFitsProviders(imageRow, ['youtube'])).toThrow(
      'This upload is an image: youtube publishes video only. Images go to instagram, bluesky, linkedin, threads, facebook, pinterest, telegram, ghost.',
    );
    let caught: unknown;
    try {
      assertUploadFitsProviders(videoRow, ['ghost']);
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      name: 'VideoUploadError',
      status: 400,
      code: 'VIDEO_PROVIDER_UNSUPPORTED',
      message: 'This upload is a video: ghost accepts images only. Upload a JPEG or PNG image instead.',
    });
  });

  it('builds the Ghost submit form with title, description, image file and Ghost account ids', () => {
    const form = buildExistingMediaForm(
      'ghost',
      {
        title: '  My post  ',
        description: '  Body copy  ',
        caption: 'ignored caption',
        tags: ['a'],
        privacyStatus: 'public',
        boardId: '',
        accountIds: [GHOST_A, GHOST_B],
        aiLabel: true,
        firstComment: 'Link',
      },
      Buffer.from([0xff, 0xd8, 0xff]),
      'image/jpeg',
    );
    expect(form.get('provider')).toBe('ghost');
    expect(form.get('title')).toBe('My post');
    expect(form.get('description')).toBe('Body copy');
    expect(form.get('caption')).toBeNull();
    expect(form.get('aiLabel')).toBeNull();
    expect(form.get('firstComment')).toBeNull();
    expect(form.get('tags')).toBeNull();
    expect(form.getAll('ghostAccountIds')).toEqual([GHOST_A, GHOST_B]);
    const media = form.get('video');
    expect(media).toBeInstanceOf(File);
    expect((media as File).type).toBe('image/jpeg');
    expect((media as File).name).toBe('image.jpg');
  });
});

describe('Ghost publish plan and instance limits', () => {
  it('keeps the title and description untruncated and uses the Ghost account field', () => {
    const title = 'A very long title '.repeat(200);
    const description = 'A very long description '.repeat(200);
    const plan = buildProviderPlan('ghost', title, scheduleForGhost(), description);
    expect(field(plan, 'title')).toBe(title);
    expect(field(plan, 'description')).toBe(description.trim());
    expect(plan.fields.filter(([key]) => key === 'ghostAccountIds')).toEqual([
      ['ghostAccountIds', GHOST_A],
    ]);
    expect(plan.fields.some(([key]) => key === 'caption')).toBe(false);
    expect(plan.fields.some(([key]) => key === 'tags')).toBe(false);
  });

  it('requires a Ghost title and an account', () => {
    expect(() => buildProviderPlan('ghost', '   ', scheduleForGhost(), 'copy')).toThrow(
      'ghost publish requires a non-empty title',
    );
    const noAccounts = makeSchedule({ providers: ['ghost'], accountIds: emptyAccountIds() });
    expect(() => buildProviderPlan('ghost', 'T', noAccounts, 'copy')).toThrow(
      'ghost publish requires at least one account id',
    );
    expect(() => buildProviderPlan('ghost', 'T', scheduleForGhost(), '   ')).toThrow(PublishPlanError);
  });

  it('accepts content exactly at the site limit and rejects longer content without truncating', () => {
    const limits: AccountLimitMap = { ghost: { [GHOST_A]: { titleMaxChars: 10, bodyMaxChars: 5 } } };
    const atLimit = buildProviderPlan('ghost', '😀'.repeat(10), scheduleForGhost(), ' 12345 ', null, {}, limits);
    expect(field(atLimit, 'title')).toHaveLength(20);
    expect(field(atLimit, 'description')).toBe('12345');

    expect(() =>
      buildProviderPlan('ghost', '😀'.repeat(11), scheduleForGhost(), '12345', null, {}, limits),
    ).toThrowError(PublishPlanError);
    expect(() =>
      buildProviderPlan('ghost', '😀'.repeat(11), scheduleForGhost(), '12345', null, {}, limits),
    ).toThrow('ghost publish title is too long for this site: 11 characters; the site allows at most 10');
    expect(() =>
      buildProviderPlan('ghost', 'T', scheduleForGhost(), '123456', null, {}, limits),
    ).toThrow('ghost publish description is too long for this site: 6 characters; the site allows at most 5');
  });

  it('enforces limits per selected account and ignores unselected accounts', () => {
    const limits: AccountLimitMap = {
      ghost: {
        [GHOST_A]: { titleMaxChars: 5 },
        [GHOST_B]: { titleMaxChars: 20 },
      },
    };
    expect(() =>
      buildProviderPlan('ghost', '123456', scheduleForGhost([GHOST_A, GHOST_B]), 'copy', null, {}, limits),
    ).toThrow('too long for this site');
    expect(() =>
      buildProviderPlan('ghost', '12345678901234567890', scheduleForGhost([GHOST_A, GHOST_B]), 'copy', null, {}, limits),
    ).toThrow('ghost publish title is too long for this site: 20 characters; the site allows at most 5');
    const onlySecond = buildProviderPlan(
      'ghost',
      '12345678901234567890',
      scheduleForGhost([GHOST_A, GHOST_B]),
      'copy',
      [GHOST_B],
      {},
      limits,
    );
    expect(onlySecond.accountIds).toEqual([GHOST_B]);
    expect(field(onlySecond, 'title')).toBe('12345678901234567890');
  });

  it('applies the same limits through validateRequiredPublishFields', () => {
    const schedule = scheduleForGhost();
    expect(() =>
      validateRequiredPublishFields({
        schedule,
        title: 'T',
        description: 'D',
        boundAccounts: null,
        mediaKind: 'upload',
        mediaRef: 'upload-1',
        requireMedia: true,
        accountLimits: { ghost: { [GHOST_A]: { titleMaxChars: 1 } } },
      }),
    ).not.toThrow();
    expect(() =>
      validateRequiredPublishFields({
        schedule,
        title: 'Too long',
        description: 'D',
        boundAccounts: null,
        mediaKind: 'upload',
        mediaRef: 'upload-1',
        requireMedia: true,
        accountLimits: { ghost: { [GHOST_A]: { titleMaxChars: 3 } } },
      }),
    ).toThrow('ghost publish title is too long for this site: 8 characters; the site allows at most 3');
  });

  it('rejects an over-limit Ghost title through the publish-existing plan validation', () => {
    const ids = {} as Record<SocialProvider, string[]>;
    for (const provider of SOCIAL_PROVIDERS) ids[provider] = [];
    ids.ghost = [GHOST_A];
    expect(() =>
      validatePublishExistingPlan({
        userId: 'user-1',
        personaId: '33333333-3333-4333-8333-333333333333',
        providers: ['ghost'],
        accountIds: ids,
        pinterestBoardId: null,
        title: 'Sixteen chars!!',
        description: 'Body',
        mediaKind: 'upload',
        mediaRef: 'upload-1',
        requireMedia: true,
        accountLimits: { ghost: { [GHOST_A]: { titleMaxChars: 5 } } },
      }),
    ).toThrow(PublishPlanError);
  });
});

describe('parseAccountLimitMetadata', () => {
  it('reads camelCase and snake_case positive integer limits from account metadata', () => {
    expect(parseAccountLimitMetadata({ limits: { titleMaxChars: 80, bodyMaxChars: 2000 } })).toEqual({
      titleMaxChars: 80,
      bodyMaxChars: 2000,
    });
    expect(parseAccountLimitMetadata({ limits: { title_max_chars: 70, body_max_chars: 1800 } })).toEqual({
      titleMaxChars: 70,
      bodyMaxChars: 1800,
    });
    expect(parseAccountLimitMetadata({ limits: { titleMaxChars: 60 } })).toEqual({ titleMaxChars: 60 });
    expect(parseAccountLimitMetadata({ limits: { body_max_chars: 1000 } })).toEqual({ bodyMaxChars: 1000 });
  });

  it('ignores missing, malformed and non-positive limits', () => {
    for (const metadata of [
      null,
      undefined,
      'x',
      {},
      { limits: null },
      { limits: [] },
      { limits: {} },
      { limits: { titleMaxChars: 0 } },
      { limits: { titleMaxChars: -1 } },
      { limits: { titleMaxChars: 1.5 } },
      { limits: { titleMaxChars: '80' } },
      { limits: { bodyMaxChars: true } },
    ]) {
      expect(parseAccountLimitMetadata(metadata), JSON.stringify(metadata)).toBeNull();
    }
  });
});

describe('loadAccountLimits', () => {
  function chainClient(
    rows: unknown[] | null,
    error: unknown = null,
    onEq?: (column: string, value: string) => void,
  ): { client: SupabaseClient; from: ReturnType<typeof vi.fn> } {
    let eqCalls = 0;
    const chain: Record<string, unknown> = {};
    chain.select = vi.fn(() => chain);
    chain.eq = vi.fn((column: string, value: string) => {
      eqCalls += 1;
      onEq?.(column, value);
      if (eqCalls === 2) return Promise.resolve({ data: rows, error });
      return chain;
    });
    const from = vi.fn(() => chain);
    return { client: { from } as unknown as SupabaseClient, from };
  }

  it('skips the database query unless Ghost is selected with account ids', async () => {
    const { client, from } = chainClient([]);
    expect(await loadAccountLimits(client, 'user-1', ['youtube', 'instagram'], { youtube: ['UC1'] })).toEqual({});
    expect(await loadAccountLimits(client, 'user-1', ['ghost'], {})).toEqual({});
    expect(await loadAccountLimits(client, 'user-1', ['ghost'], { ghost: ['   '] })).toEqual({});
    expect(from).not.toHaveBeenCalled();
  });

  it('filters rows to the selected Ghost account ids and parses only their limits', async () => {
    const eqs: Array<string> = [];
    const { client, from } = chainClient(
      [
        { provider_account_id: GHOST_A, account_metadata: { limits: { titleMaxChars: 80, bodyMaxChars: 2000 } } },
        { provider_account_id: GHOST_B, account_metadata: { limits: { title_max_chars: 90 } } },
        { provider_account_id: 'https://unwanted.example/ghost', account_metadata: { limits: { titleMaxChars: 5 } } },
        { provider_account_id: GHOST_A, account_metadata: {} },
        null,
        { provider_account_id: 42, account_metadata: { limits: { titleMaxChars: 5 } } },
      ],
      null,
      (column, value) => eqs.push(`${column}=${value}`),
    );
    const limits = await loadAccountLimits(client, 'user-1', ['ghost'], { ghost: [GHOST_A, GHOST_B] });
    expect(limits).toEqual({
      ghost: {
        [GHOST_A]: { titleMaxChars: 80, bodyMaxChars: 2000 },
        [GHOST_B]: { titleMaxChars: 90 },
      },
    });
    expect(from).toHaveBeenCalledWith('social_accounts');
    expect(eqs).toEqual(['user_id=user-1', 'provider=ghost']);
  });

  it('returns no limits when the rows carry none', async () => {
    const { client } = chainClient([{ provider_account_id: GHOST_A, account_metadata: { siteTitle: 'x' } }]);
    expect(await loadAccountLimits(client, 'user-1', ['ghost'], { ghost: [GHOST_A] })).toEqual({});
  });

  it('propagates database errors instead of silently ignoring limits', async () => {
    const { client } = chainClient(null, { message: 'db down' });
    await expect(loadAccountLimits(client, 'user-1', ['ghost'], { ghost: [GHOST_A] })).rejects.toThrow(
      'Failed to load account limits: db down',
    );
  });

  it('is loaded by validateStoredPublishSlot before accepting a Ghost slot', async () => {
    const scheduleRow = {
      id: 'sched-1',
      user_id: 'user-1',
      persona_id: null,
      providers: ['ghost'],
      ghost_account_ids: [GHOST_A],
      pinterest_board_id: null,
    };
    const slot = {
      title: 'Too long title',
      description: 'Body',
      media_kind: 'upload',
      media_ref: 'upload-1',
      youtube_tags: null,
      youtube_privacy: null,
    };
    const overLimit = chainClient([
      { provider_account_id: GHOST_A, account_metadata: { limits: { titleMaxChars: 4 } } },
    ]);
    await expect(validateStoredPublishSlot(overLimit.client, slot, scheduleRow)).rejects.toMatchObject({
      name: 'PublishPlanError',
      message: 'ghost publish title is too long for this site: 14 characters; the site allows at most 4',
    });

    const atLimit = chainClient([
      { provider_account_id: GHOST_A, account_metadata: { limits: { titleMaxChars: 14, bodyMaxChars: 4 } } },
    ]);
    await expect(validateStoredPublishSlot(atLimit.client, slot, scheduleRow)).resolves.toBeUndefined();

    const overBody = chainClient([
      { provider_account_id: GHOST_A, account_metadata: { limits: { bodyMaxChars: 3 } } },
    ]);
    await expect(
      validateStoredPublishSlot(overBody.client, { ...slot, title: 'Fine' }, scheduleRow),
    ).rejects.toThrow('ghost publish description is too long for this site: 4 characters; the site allows at most 3');
  });
});
