import { describe, expect, it } from 'vitest';

import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/contracts/providers';
import {
  publishExistingContextFailure,
  publishExistingInputPlanFailure,
  publishExistingPlanFailure,
  validatePublishExistingContext,
  validatePublishExistingPlan,
  type PublishExistingPlanFields,
} from '../plan-validation';
import type { PublishExistingContext } from '../context';
import type { PublishExistingRequest } from '../schema';

function accountIds(overrides: Partial<Record<SocialProvider, string[]>> = {}): Record<SocialProvider, string[]> {
  const ids = {} as Record<SocialProvider, string[]>;
  for (const provider of SOCIAL_PROVIDERS) ids[provider] = overrides[provider] ?? [];
  return ids;
}

function fields(overrides: Partial<PublishExistingPlanFields> = {}): PublishExistingPlanFields {
  return {
    userId: 'user-1',
    personaId: '33333333-3333-4333-8333-333333333333',
    providers: ['youtube'],
    accountIds: accountIds({ youtube: ['UC1'] }),
    pinterestBoardId: null,
    title: 'Porto in one minute',
    description: 'A short guide to Porto',
    youtubeTags: null,
    youtubePrivacy: null,
    mediaKind: 'upload',
    mediaRef: 'upload-1',
    requireMedia: true,
    ...overrides,
  };
}

describe('validatePublishExistingPlan', () => {
  it('accepts a complete scheduled youtube plan with tags derived from the title', () => {
    expect(() => validatePublishExistingPlan(fields())).not.toThrow();
  });

  it.each([
    ['a scheduled youtube title deriving zero tags', { title: '!!!' }, 'youtube publish requires at least one tag'],
    ['a blank description', { description: '   ' }, 'slot has no video description'],
    ['no providers', { providers: [] }, 'at least one publish provider is required'],
    ['a provider without accounts', { accountIds: accountIds() }, 'youtube publish requires at least one account id'],
    [
      'pinterest without a board',
      { providers: ['pinterest'] as SocialProvider[], accountIds: accountIds({ pinterest: ['pin-1'] }) },
      'pinterest publish requires a board id',
    ],
    ['missing media', { mediaKind: null, mediaRef: null }, 'media is required'],
  ])('rejects %s before anything is created', (_label, overrides, message) => {
    expect(() => validatePublishExistingPlan(fields(overrides))).toThrow(message);
  });

  it('answers 400 naming the tags field when derived youtube tags are empty', async () => {
    const response = publishExistingPlanFailure(fields({ title: '!!!' }), 'POST /api/media/publish-existing');
    expect(response).not.toBeNull();
    expect(response?.status).toBe(400);
    await expect(response?.json()).resolves.toMatchObject({
      success: false,
      code: 'VALIDATION_FAILED',
      field: 'tags',
      error: 'youtube publish requires at least one tag',
    });
  });

  it('answers 400 naming title or description when a Ghost site limit is exceeded, without truncating', async () => {
    const ghost = {
      providers: ['ghost'] as SocialProvider[],
      accountIds: accountIds({ ghost: ['https://blog.example.com/ghost'] }),
      title: 'Too long for this site',
      description: 'Body copy',
      accountLimits: { ghost: { 'https://blog.example.com/ghost': { titleMaxChars: 5, bodyMaxChars: 4 } } },
    };
    const titleResponse = publishExistingPlanFailure(fields(ghost), 'POST /api/media/publish-existing');
    expect(titleResponse?.status).toBe(400);
    await expect(titleResponse?.json()).resolves.toMatchObject({
      success: false,
      code: 'VALIDATION_FAILED',
      field: 'title',
      error: 'ghost publish title is too long for this site: 22 characters; the site allows at most 5',
    });
    const bodyResponse = publishExistingPlanFailure(
      fields({ ...ghost, title: 'Fine' }),
      'POST /api/media/publish-existing',
    );
    expect(bodyResponse?.status).toBe(400);
    await expect(bodyResponse?.json()).resolves.toMatchObject({
      success: false,
      code: 'VALIDATION_FAILED',
      field: 'description',
      error: 'ghost publish description is too long for this site: 9 characters; the site allows at most 4',
    });
    expect(
      publishExistingPlanFailure(
        fields({ ...ghost, title: 'Fine', description: 'Body', accountLimits: { ghost: { 'https://blog.example.com/ghost': { titleMaxChars: 4, bodyMaxChars: 4 } } } }),
        'POST /api/media/publish-existing',
      ),
    ).toBeNull();
  });

  it('returns no failure for a complete plan', () => {
    expect(publishExistingPlanFailure(fields(), 'POST /api/media/publish-existing')).toBeNull();
  });

  it.each([
    ['description', { description: '   ' }],
    ['publishing.pinterestBoardId', { providers: ['pinterest'] as SocialProvider[], accountIds: accountIds({ pinterest: ['pin-1'] }) }],
    ['publishing.accounts', { accountIds: accountIds() }],
    ['publishing.providers', { providers: [] }],
    ['title', { title: '   ', youtubeTags: ['porto'] }],
    ['media', { mediaKind: null, mediaRef: null }],
  ])('answers 400 naming %s when that field is missing', async (field, overrides) => {
    const response = publishExistingPlanFailure(fields(overrides), 'POST /api/media/publish-existing');
    expect(response?.status).toBe(400);
    await expect(response?.json()).resolves.toMatchObject({ success: false, field });
  });

  it('validates an input plan for upload and inline image media', () => {
    const base: PublishExistingRequest = {
      media: { kind: 'upload', uploadId: '00000000-0000-4000-8000-000000000001' },
      title: 'Porto in one minute',
      description: 'A short guide to Porto',
      personaId: '33333333-3333-4333-8333-333333333333',
      publishing: { mode: 'scheduled', providers: ['youtube'], accounts: undefined, schedule: undefined, pinterestBoardId: null },
      tags: undefined,
      privacyStatus: undefined,
      caption: undefined,
      firstComment: null,
      promptVersionId: undefined,
      thumbnailUploadId: undefined,
      idempotencyKey: undefined,
    };
    const ids = accountIds({ youtube: ['UC1'] });
    expect(publishExistingInputPlanFailure(base, 'user-1', '33333333-3333-4333-8333-333333333333', ids, 'POST /x')).toBeNull();
    const image = { ...base, media: { kind: 'image', imageData: 'AAAA', contentType: 'image/png' } as const };
    expect(publishExistingInputPlanFailure(image, 'user-1', '33333333-3333-4333-8333-333333333333', ids, 'POST /x')).toBeNull();
    const blank = { ...base, description: ' ' };
    expect(publishExistingInputPlanFailure(blank, 'user-1', '33333333-3333-4333-8333-333333333333', ids, 'POST /x')?.status).toBe(400);
  });

  it('validates a context plan from upload, image, and missing media', () => {
    const input: PublishExistingRequest = {
      media: { kind: 'upload', uploadId: '00000000-0000-4000-8000-000000000001' },
      title: 'Porto in one minute',
      description: 'A short guide to Porto',
      personaId: '33333333-3333-4333-8333-333333333333',
      publishing: { mode: 'asap', providers: ['youtube'], accounts: undefined, schedule: undefined, pinterestBoardId: null },
      tags: ['porto'],
      privacyStatus: 'public',
      caption: undefined,
      firstComment: null,
      promptVersionId: undefined,
      thumbnailUploadId: undefined,
      idempotencyKey: undefined,
    };
    const ctx = {
      route: 'POST /x',
      userId: 'user-1',
      input,
      accountIds: accountIds({ youtube: ['UC1'] }),
      uploadRow: { id: 'upload-1' },
      image: null,
    } as unknown as PublishExistingContext;
    expect(() => validatePublishExistingContext(ctx)).not.toThrow();
    expect(publishExistingContextFailure(ctx)).toBeNull();
    const imageCtx = { ...ctx, uploadRow: null, image: { buffer: Buffer.from('x'), contentType: 'image/png' } } as unknown as PublishExistingContext;
    expect(publishExistingContextFailure(imageCtx)).toBeNull();
    const bareCtx = { ...ctx, uploadRow: null, image: null } as unknown as PublishExistingContext;
    expect(publishExistingContextFailure(bareCtx)?.status).toBe(400);
  });
});
