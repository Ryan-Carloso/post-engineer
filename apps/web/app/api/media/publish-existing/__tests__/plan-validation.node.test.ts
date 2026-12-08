import { describe, expect, it } from 'vitest';

import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/contracts/providers';
import {
  publishExistingPlanFailure,
  validatePublishExistingPlan,
  type PublishExistingPlanFields,
} from '../plan-validation';

function accountIds(overrides: Partial<Record<SocialProvider, string[]>> = {}): Record<SocialProvider, string[]> {
  const ids = {} as Record<SocialProvider, string[]>;
  for (const provider of SOCIAL_PROVIDERS) ids[provider] = overrides[provider] ?? [];
  return ids;
}

function fields(overrides: Partial<PublishExistingPlanFields> = {}): PublishExistingPlanFields {
  return {
    userId: 'user-1',
    personaId: null,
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

  it('returns no failure for a complete plan', () => {
    expect(publishExistingPlanFailure(fields(), 'POST /api/media/publish-existing')).toBeNull();
  });
});
