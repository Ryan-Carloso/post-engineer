import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/access', () => ({ assertAccessActive: vi.fn(async () => null) }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({ applyRateLimit: vi.fn(async () => null), RATE_LIMITS: { publishExisting: {} } }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), generateLogId: vi.fn(() => 'log-1') },
}));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/pipeline-legacy-publish', () => ({
  resolvePublishExistingGate: vi.fn(async () => ({ ok: true, approvalMode: 'yolo' })),
}));
vi.mock('@/lib/videos/signed-upload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/videos/signed-upload')>()),
  assertUploadFitsProviders: vi.fn(),
  createSupabaseVideoUploadStore: vi.fn(() => ({})),
}));
vi.mock('@/lib/videos/upload-slot-reference', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/videos/upload-slot-reference')>()),
  assertUploadNotScheduled: vi.fn(async () => undefined),
}));
vi.mock('../media-resolve', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../media-resolve')>()),
  loadReadyVideoUpload: vi.fn(async () => ({ id: UPLOAD_ID })),
}));
vi.mock('../resolve-accounts', () => ({
  resolvePublishAccounts: vi.fn(async () => ({ accountIds: { youtube: ['UC1'] }, reconnectWarning: null })),
}));
vi.mock('../replay', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../replay')>()),
  replaySchedule: vi.fn(async () => null),
}));
vi.mock('../slot-media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../slot-media')>()),
  stageSlotMedia: vi.fn(async () => ({ media: { kind: 'upload', ref: UPLOAD_ID, contentType: 'video/mp4', storedImagePath: null } })),
}));
vi.mock('../near-duplicate-copy', () => ({ nearDuplicateCopyWarning: vi.fn(async () => null) }));
vi.mock('../related-post', () => ({ checkRelatedPost: vi.fn() }));

import { POST } from '../route';
import { checkRelatedPost } from '../related-post';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const USER_ID = 'user-1';
const UPLOAD_ID = '22222222-2222-4222-8222-222222222222';
const LONG_ID = '44444444-4444-4444-8444-444444444444';

let slotRows: Array<Record<string, unknown>>;

function fakeSupabase() {
  return {
    from: vi.fn((table: string) => ({
      insert: vi.fn((rows: unknown) => {
        if (table === 'schedules') return Promise.resolve({ error: null });
        slotRows = rows as Array<Record<string, unknown>>;
        return {
          select: vi.fn(async () => ({
            data: [{ id: 'slot-new', slot_at: '2026-12-02T10:00:00.000Z', title: 'Short', status: 'ready' }],
            error: null,
          })),
        };
      }),
    })),
  };
}

function body(overrides: Record<string, unknown> = {}, mode: 'scheduled' | 'asap' = 'scheduled'): Record<string, unknown> {
  const publishAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
  publishAt.setUTCSeconds(0, 0);
  return {
    media: { kind: 'upload', uploadId: UPLOAD_ID },
    title: 'Short',
    description: 'The short cut of the long video.',
    publishing: {
      mode,
      providers: ['youtube'],
      accounts: { youtube: ['UC1'] },
      ...(mode === 'scheduled' ? { schedule: { publishAt: publishAt.toISOString(), timezone: 'UTC' } } : {}),
    },
    tags: ['porto'],
    privacyStatus: 'public',
    relatedPostId: LONG_ID,
    ...overrides,
  };
}

function post(payload: Record<string, unknown>): Promise<Response> {
  return POST(
    new Request('https://post-engineer.com/api/media/publish-existing', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  slotRows = [];
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 't', personaIds: ['persona-1'] },
    error: null,
  } as never);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(fakeSupabase() as never);
  vi.mocked(checkRelatedPost).mockResolvedValue('ok');
});

describe('POST /api/media/publish-existing relatedPostId', () => {
  it('stores the long slot id on the scheduled slot after checking it for the caller', async () => {
    const response = await post(body());

    expect(response.status).toBe(200);
    expect(checkRelatedPost).toHaveBeenCalledWith(expect.anything(), {
      relatedPostId: LONG_ID,
      userId: USER_ID,
      personaScope: ['persona-1'],
    });
    expect(slotRows[0]).toMatchObject({ related_post_id: LONG_ID });
  });

  it('stores no link and skips the check when relatedPostId is absent', async () => {
    const response = await post(body({ relatedPostId: undefined }));

    expect(response.status).toBe(200);
    expect(checkRelatedPost).not.toHaveBeenCalled();
    expect(slotRows[0]).toMatchObject({ related_post_id: null });
  });

  it('answers 404 RELATED_POST_NOT_FOUND for a post the caller cannot see, before inserting anything', async () => {
    vi.mocked(checkRelatedPost).mockResolvedValue('not_found');
    const response = await post(body());

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: 'RELATED_POST_NOT_FOUND' });
    expect(slotRows).toEqual([]);
  });

  it('answers 400 for a post that does not publish to YouTube', async () => {
    vi.mocked(checkRelatedPost).mockResolvedValue('not_youtube');
    const response = await post(body());

    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain('relatedPostId');
    expect(slotRows).toEqual([]);
  });

  it('answers a 500 when the post lookup fails', async () => {
    vi.mocked(checkRelatedPost).mockResolvedValue('error');
    const response = await post(body());

    expect(response.status).toBe(500);
    expect(slotRows).toEqual([]);
  });

  it('answers 400 for an ASAP publish, which has no slot to wait on', async () => {
    const response = await post(body({}, 'asap'));

    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain('relatedPostId only applies to scheduled posts');
    expect(checkRelatedPost).not.toHaveBeenCalled();
  });

  it('answers 400 when the description leaves no room for the link', async () => {
    const response = await post(body({ description: 'x'.repeat(4950) }));

    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain('description must be at most 4900 characters');
    expect(checkRelatedPost).not.toHaveBeenCalled();
  });

  it('answers 400 when the first comment leaves no room for the link', async () => {
    const response = await post(body({ firstComment: 'x'.repeat(901) }));

    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain('firstComment must be at most 900 characters');
  });

  it('answers 400 for a relatedPostId that is not a UUID', async () => {
    const response = await post(body({ relatedPostId: 'not-a-uuid' }));

    expect(response.status).toBe(400);
    expect(JSON.stringify(await response.json())).toContain('relatedPostId must be a UUID');
  });
});
