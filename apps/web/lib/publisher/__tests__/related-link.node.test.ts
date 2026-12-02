import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { logger } from '@/lib/logger';
import { BINDING_RETRY_DELAY_SECONDS } from '@/lib/publisher/constants';
import { publishSlot, type PublishSlotDeps } from '@/lib/publisher/publish-slot';
import type { PublishFn } from '@/lib/publisher/publish-accounts';
import { youtubeLinkOf } from '@/lib/publisher/related-link';
import type { PublisherStore } from '@/lib/publisher/store-types';
import type { PublishContentResult } from '@/lib/upload/publish-content';
import { NOW, SLOT_ID, makeSlot, makeStore } from './helpers';

const LONG_ID = 'long-slot-1';
const LONG_URL = 'https://www.youtube.com/watch?v=longvideo01';

function completed(): PublishContentResult {
  return { ok: true, response: { success: true, results: [{ accountId: 'yt-1', success: true, videoUrl: 'https://yt/short' }] as never } };
}

function build(storeOverrides: Partial<PublisherStore> = {}) {
  const forms: FormData[] = [];
  const publish: PublishFn = vi.fn(async (input) => {
    forms.push(input.formData);
    return completed();
  });
  const store = makeStore(storeOverrides);
  const deps: PublishSlotDeps = {
    store,
    publish,
    clock: () => NOW,
    track: vi.fn(),
    discord: vi.fn(async () => true),
    mailFailed: vi.fn(async () => undefined),
    mailPartial: vi.fn(async () => undefined),
    newLogId: () => 'log-1',
  };
  return { deps, store, publish, forms };
}

describe('youtubeLinkOf', () => {
  it('returns the video url of the published YouTube outcome', () => {
    const outcomes = [
      { provider: 'bluesky', accountId: 'bs-1', status: 'published', videoUrl: 'https://bsky/1' },
      { provider: 'youtube', accountId: 'yt-1', status: 'published', videoUrl: LONG_URL },
    ];
    expect(youtubeLinkOf(outcomes)).toBe(LONG_URL);
  });

  it('ignores a YouTube outcome that did not publish or has no url', () => {
    expect(youtubeLinkOf([{ provider: 'youtube', accountId: 'yt-1', status: 'failed', videoUrl: LONG_URL }])).toBeNull();
    expect(youtubeLinkOf([{ provider: 'youtube', accountId: 'yt-1', status: 'published' }])).toBeNull();
  });

  it('returns null for data that is not an outcome list', () => {
    expect(youtubeLinkOf(null)).toBeNull();
    expect(youtubeLinkOf('nope')).toBeNull();
    expect(youtubeLinkOf([null, 4])).toBeNull();
  });
});

describe('publishSlot with a related long video', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('puts the long video link in the description and the first comment', async () => {
    const relatedVideoLink = vi.fn(async () => ({ found: true as const, link: LONG_URL }));
    const { deps, forms } = build({ relatedVideoLink });
    const published = await publishSlot(deps, makeSlot({ relatedPostId: LONG_ID, firstComment: 'Full story below' }));

    expect(published).toBe(true);
    expect(relatedVideoLink).toHaveBeenCalledWith(LONG_ID);
    expect(forms[0]!.get('description')).toBe(`A short guide to Porto\n\n${LONG_URL}`);
    expect(forms[0]!.get('firstComment')).toBe(`Full story below\n\n${LONG_URL}`);
  });

  it('uses the link alone as the first comment when the slot has none', async () => {
    const { deps, forms } = build({ relatedVideoLink: vi.fn(async () => ({ found: true as const, link: LONG_URL })) });
    await publishSlot(deps, makeSlot({ relatedPostId: LONG_ID }));
    expect(forms[0]!.get('firstComment')).toBe(LONG_URL);
  });

  it('fails the slot once, without publishing, when the long video never reached YouTube', async () => {
    const { deps, store, publish } = build({ relatedVideoLink: vi.fn(async () => ({ found: true as const, link: null })) });
    const published = await publishSlot(deps, makeSlot({ relatedPostId: LONG_ID }));

    expect(published).toBe(false);
    expect(publish).not.toHaveBeenCalled();
    expect(store.updates.at(-1)).toMatchObject({
      status: 'failed',
      error: 'the long video this short links to has no published YouTube link',
    });
    expect(deps.mailFailed).toHaveBeenCalledTimes(1);
  });

  it('fails the slot once when the related slot no longer exists', async () => {
    const { deps, store, publish } = build({ relatedVideoLink: vi.fn(async () => ({ found: false as const })) });
    const published = await publishSlot(deps, makeSlot({ relatedPostId: LONG_ID }));

    expect(published).toBe(false);
    expect(publish).not.toHaveBeenCalled();
    expect(store.updates.at(-1)).toMatchObject({
      status: 'failed',
      error: 'the long video this short links to no longer exists',
    });
  });

  it('leaves the slot for a quick retry and logs when the related read fails', async () => {
    const failure = new Error('connection reset');
    const { deps, store, publish } = build({
      relatedVideoLink: vi.fn(async () => {
        throw failure;
      }),
    });
    const published = await publishSlot(deps, makeSlot({ relatedPostId: LONG_ID }));

    expect(published).toBe(false);
    expect(publish).not.toHaveBeenCalled();
    expect(store.updates).toEqual([
      { publish_not_before: new Date(NOW.getTime() + BINDING_RETRY_DELAY_SECONDS * 1000).toISOString() },
    ]);
    expect(logger.warn).toHaveBeenCalledWith(
      '[publisher] related video read failed, leaving the slot for the next tick',
      { slotId: SLOT_ID, relatedPostId: LONG_ID, reason: 'connection reset' },
    );
  });

  it('never reads the related slot for a slot without a link', async () => {
    const relatedVideoLink = vi.fn(async () => ({ found: true as const, link: LONG_URL }));
    const { deps, forms } = build({ relatedVideoLink });
    await publishSlot(deps, makeSlot());

    expect(relatedVideoLink).not.toHaveBeenCalled();
    expect(forms[0]!.get('description')).toBe('A short guide to Porto');
  });
});
