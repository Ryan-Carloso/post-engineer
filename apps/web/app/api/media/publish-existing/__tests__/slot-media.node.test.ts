import { describe, expect, it } from 'vitest';

import { readySlotRows, stageSlotMedia } from '../slot-media';
import type { PublishExistingContext } from '../context';
import type { Provider } from '../providers-validation';

const ACCOUNT_IDS = {
  youtube: [],
  instagram: [],
  bluesky: [],
  linkedin: [],
  threads: [],
  facebook: [],
  pinterest: [],
  '3speak': [],
  fanvue: [],
  telegram: [],
  tumblr: [], ghost: [],
  wordpress: [],
  blogger: ['blog-1'],
  devto: [],
  mastodon: [],
  hashnode: [],
} satisfies Record<Provider, string[]>;

function textCtx(): PublishExistingContext {
  return {
    aiLabel: false,
    route: 'POST /api/media/publish-existing',
    supabase: {} as never,
    userId: 'user-1',
    request: new Request('https://example.com/api/media/publish-existing', { method: 'POST' }),
    input: {
      media: { kind: 'text' },
      title: 'Porto notes',
      description: '<p>Hello</p>',
      personaId: '33333333-3333-4333-8333-333333333333',
      publishing: {
        mode: 'scheduled',
        providers: ['blogger'],
        accounts: { blogger: ['blog-1'] },
        schedule: { publishAt: '2026-12-01T20:00:00', timezone: 'UTC', scheduleMode: 'site' },
        pinterestBoardId: null,
      },
      tags: undefined,
      privacyStatus: undefined,
      caption: undefined,
      firstComment: null,
      promptVersionId: undefined,
      thumbnailUploadId: undefined,
      idempotencyKey: undefined,
    },
    accountIds: ACCOUNT_IDS,
    reconnectWarning: null,
    copyWarning: null,
    uploadRow: null,
    uploadRows: [],
    image: null,
    thumbnailRow: null,
    thumbnail: null,
    logId: 'log-1',
    startTime: 0,
    publishKey: 'publish-key-1',
  };
}

const SLOT = { slotAtISO: '2026-12-01T20:00:00.000Z', dayIndex: 0, timeIndex: 0 };

describe('stageSlotMedia text', () => {
  it('stages text media with no ref or content type', async () => {
    const staged = await stageSlotMedia(textCtx());

    expect(staged).toEqual({
      media: { kind: 'text', ref: null, refs: [], contentType: null, storedImagePath: null },
    });
  });

  it('writes media_kind text with null ref and content type on ready slot rows', async () => {
    const staged = await stageSlotMedia(textCtx());
    if (!('media' in staged)) throw new Error('expected staged text media');

    const rows = readySlotRows(textCtx(), 'sched-1', [SLOT], staged.media);

    expect(rows).toEqual([
      expect.objectContaining({
        schedule_id: 'sched-1',
        user_id: 'user-1',
        status: 'ready',
        media_kind: 'text',
        media_ref: null,
        media_content_type: null,
      }),
    ]);
  });
});
