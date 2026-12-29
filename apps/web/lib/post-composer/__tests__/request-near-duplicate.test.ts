import { afterEach, describe, expect, it, vi } from 'vitest';

import { publishExisting } from '../request';
import type { SubmissionPlan } from '../compose';

const PLAN: SubmissionPlan = {
  mediaKind: 'video',
  mediaCount: 1,
  mode: 'asap',
  providers: ['youtube'],
  accounts: { youtube: ['ch-1'] },
  title: 'A day in Lisbon',
  description: 'A short vlog.',
  caption: null,
  tags: ['vlog'],
  privacyStatus: 'public',
  firstComment: null,
  personaId: 'persona-1',
  pinterestBoardId: null,
  schedule: null,
};

const SIMILAR = { id: 'slot-old', title: 'A day in Lisbon', similarity: 0.9 };
const RECONNECT = { code: 'account_needs_reconnect', accounts: [{ provider: 'youtube', accountId: 'ch-1' }] };

function stubReply(body: Record<string, unknown>): void {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200 })));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('publishExisting near-duplicate copy warning', () => {
  it('reads the similar post of a scheduled result next to other warnings', async () => {
    stubReply({
      success: true,
      mode: 'scheduled',
      replayed: false,
      schedule: { id: 'schedule-1' },
      slots: [],
      warnings: [RECONNECT, { code: 'NEAR_DUPLICATE_COPY', similarPost: SIMILAR }],
    });
    const result = await publishExisting(
      { ...PLAN, mode: 'scheduled', schedule: { publishAt: '2026-12-02T20:00', timezone: 'UTC', scheduleMode: 'site' } },
      { kind: 'upload', uploadId: 'upload-1' },
      'key-1',
    );
    expect(result.similarPost).toEqual(SIMILAR);
  });

  it('reads the similar post of an asap result', async () => {
    stubReply({ success: true, mode: 'asap', replayed: false, publishes: [], warnings: [{ code: 'NEAR_DUPLICATE_COPY', similarPost: SIMILAR }] });
    const result = await publishExisting(PLAN, { kind: 'upload', uploadId: 'upload-1' }, 'key-1');
    expect(result.similarPost).toEqual(SIMILAR);
  });

  it('ignores missing, malformed and unrelated warnings', async () => {
    for (const warnings of [undefined, 'NEAR_DUPLICATE_COPY', [RECONNECT], [{ code: 'NEAR_DUPLICATE_COPY', similarPost: { id: 1 } }]]) {
      stubReply({ success: true, mode: 'asap', replayed: false, publishes: [], warnings });
      const result = await publishExisting(PLAN, { kind: 'upload', uploadId: 'upload-1' }, 'key-1');
      expect(result.similarPost).toBeNull();
    }
  });
});
