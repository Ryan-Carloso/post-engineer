import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/contracts/providers';
import {
  publishExistingContextFailure,
  publishExistingInputPlanFailure,
  publishExistingInputPlanFailureAsync,
  publishExistingPlanFailure,
  validatePublishExistingContext,
  validatePublishExistingPlan,
  type PublishExistingPlanFields,
} from '../plan-validation';
import type { PublishExistingContext } from '../context';
import type { Provider } from '../providers-validation';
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
    mediaContentType: 'video/mp4',
    mediaSizeBytes: 12,
    requireMedia: true,
    ...overrides,
  };
}

function contextInput(): PublishExistingRequest {
  return {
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

  it('validates an input plan for upload and inline image media', async () => {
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
    expect(publishExistingInputPlanFailure(base, 'user-1', '33333333-3333-4333-8333-333333333333', ids, 'POST /x')?.status).toBe(400);
    const facts = {
      declared_content_type: 'video/mp4',
      detected_content_type: 'video/mp4',
      size_bytes: 12,
    };
    expect(
      await publishExistingInputPlanFailureAsync(
        factsClient(facts),
        base,
        'user-1',
        '33333333-3333-4333-8333-333333333333',
        ids,
        'POST /x',
      ),
    ).toBeNull();
    const noFacts = { declared_content_type: null, detected_content_type: null, size_bytes: null };
    expect(
      (
        await publishExistingInputPlanFailureAsync(
          factsClient(noFacts),
          base,
          'user-1',
          '33333333-3333-4333-8333-333333333333',
          ids,
          'POST /x',
        )
      )?.status,
    ).toBe(400);
    const otherUserFacts = await publishExistingInputPlanFailureAsync(
      factsClient(facts, 'another-user'),
      base,
      'user-1',
      '33333333-3333-4333-8333-333333333333',
      ids,
      'POST /x',
    );
    expect(otherUserFacts?.status).toBe(404);
    await expect(otherUserFacts?.json()).resolves.toMatchObject({ code: 'VIDEO_UPLOAD_NOT_FOUND', field: 'media' });
    const missingFacts = await publishExistingInputPlanFailureAsync(
      factsClient(null, 'user-1', true),
      base,
      'user-1',
      '33333333-3333-4333-8333-333333333333',
      ids,
      'POST /x',
    );
    expect(missingFacts?.status).toBe(404);
    await expect(missingFacts?.json()).resolves.toMatchObject({ code: 'VIDEO_UPLOAD_NOT_FOUND', field: 'media' });
    const image = {
      ...base,
      media: { kind: 'image', imageData: 'AAAA', contentType: 'image/png' } as const,
      publishing: { ...base.publishing, providers: ['instagram'] as Provider[] },
    };
    const imageIds = accountIds({ instagram: ['ig-1'] });
    expect(publishExistingInputPlanFailure(image, 'user-1', '33333333-3333-4333-8333-333333333333', imageIds, 'POST /x')).toBeNull();
    expect(publishExistingInputPlanFailure({ ...image, publishing: base.publishing }, 'user-1', '33333333-3333-4333-8333-333333333333', ids, 'POST /x')?.status).toBe(400);
    const blank = { ...base, description: ' ' };
    expect(publishExistingInputPlanFailure(blank, 'user-1', '33333333-3333-4333-8333-333333333333', ids, 'POST /x')?.status).toBe(400);
  });

  it('names the upload content type when the provider cannot publish that media', async () => {
    const response = publishExistingInputPlanFailure(
      contextInput(),
      'user-1',
      '33333333-3333-4333-8333-333333333333',
      accountIds({ youtube: ['UC1'] }),
      'POST /x',
      'image/png',
    );
    expect(response?.status).toBe(400);
    await expect(response?.json()).resolves.toMatchObject({
      success: false,
      field: 'publishing.providers',
      error: 'youtube cannot publish image media (image/png): choose a different media or provider',
    });
    expect(
      publishExistingInputPlanFailure(
        contextInput(),
        'user-1',
        '33333333-3333-4333-8333-333333333333',
        accountIds({ youtube: ['UC1'] }),
        'POST /x',
        'video/mp4',
      ),
    ).toBeNull();
  });

  it('names the inline image content type when the provider cannot publish images', async () => {
    const image: PublishExistingRequest = {
      ...contextInput(),
      media: { kind: 'image', imageData: 'AAAA', contentType: 'image/png' },
    };
    const response = publishExistingInputPlanFailure(
      image,
      'user-1',
      '33333333-3333-4333-8333-333333333333',
      accountIds({ youtube: ['UC1'] }),
      'POST /x',
    );
    expect(response?.status).toBe(400);
    await expect(response?.json()).resolves.toMatchObject({
      success: false,
      field: 'publishing.providers',
      error: 'youtube cannot publish image media (image/png): choose a different media or provider',
    });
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
      uploadRow: {
        id: 'upload-1',
        declared_content_type: 'video/mp4',
        detected_content_type: 'video/mp4',
        size_bytes: 12,
      },
      image: null,
    } as unknown as PublishExistingContext;
    expect(() => validatePublishExistingContext(ctx)).not.toThrow();
    expect(publishExistingContextFailure(ctx)).toBeNull();
    const imageCtx = {
      ...ctx,
      input: { ...input, publishing: { ...input.publishing, providers: ['instagram'] } },
      accountIds: accountIds({ instagram: ['ig-1'] }),
      uploadRow: null,
      image: { buffer: Buffer.from('x'), contentType: 'image/png' },
    } as unknown as PublishExistingContext;
    expect(publishExistingContextFailure(imageCtx)).toBeNull();
    const bareCtx = { ...ctx, uploadRow: null, image: null } as unknown as PublishExistingContext;
    expect(publishExistingContextFailure(bareCtx)?.status).toBe(400);
    const factslessCtx = { ...ctx, uploadRow: { id: 'upload-1' } } as unknown as PublishExistingContext;
    expect(publishExistingContextFailure(factslessCtx)?.status).toBe(400);
  });
  it('falls back to the declared media content type when the detected type is empty', async () => {
    const ctx = {
      route: 'POST /x',
      userId: 'user-1',
      input: contextInput(),
      accountIds: accountIds({ youtube: ['UC1'] }),
      uploadRow: { id: 'upload-1', detected_content_type: '', declared_content_type: 'image/png' },
      image: null,
    } as unknown as PublishExistingContext;
    const response = publishExistingContextFailure(ctx);
    expect(response?.status).toBe(400);
    await expect(response?.json()).resolves.toMatchObject({
      success: false,
      field: 'publishing.providers',
      error: 'youtube cannot publish image media (image/png): choose a different media or provider',
    });
  });
});

function factsClient(
  facts: Record<string, unknown> | null,
  ownerId = 'user-1',
  requireOwnerFilter = false,
): SupabaseClient {
  const chain = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    const builder: Record<string, unknown> = {};
    builder.select = () => builder;
    builder.eq = (column: string, value: unknown) => {
      filters.push([column, value]);
      return builder;
    };
    builder.in = async () => ({ data: [], error: null });
    builder.maybeSingle = async () => {
      const id = filters.find(([column]) => column === 'id')?.[1];
      const userId = filters.find(([column]) => column === 'user_id')?.[1];
      const matchesId = id === '00000000-0000-4000-8000-000000000001';
      const matchesOwner = userId === undefined ? !requireOwnerFilter : userId === ownerId;
      return {
        data: table === 'video_uploads' && matchesId && matchesOwner ? facts : null,
        error: null,
      };
    };
    builder.then = (resolve: (value: unknown) => void) => resolve({ data: [], error: null });
    return builder;
  };
  return { from: (table: string) => chain(table) } as unknown as SupabaseClient;
}
