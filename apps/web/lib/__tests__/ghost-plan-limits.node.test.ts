import { describe, expect, it, vi } from 'vitest';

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
  providerSupportsMedia,
  providerRejectsVideo,
} from '@/lib/contracts/providers';
import { PublishPlanError, buildProviderPlan } from '@/lib/publisher/plan';
import { makeSchedule, emptyAccountIds } from '@/lib/publisher/__tests__/helpers';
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
    expect(providerSupportsMedia('ghost', 'image')).toBe(true);
    expect(providerSupportsMedia('ghost', 'video')).toBe(false);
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
      'This upload is an image: youtube publishes video only. Images go to instagram, bluesky, linkedin, threads, facebook, pinterest, telegram, tumblr, ghost, wordpress, hashnode.',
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

describe('Ghost publish plan', () => {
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

});
