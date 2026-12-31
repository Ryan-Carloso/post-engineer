import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@/lib/access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/access')>()),
  assertAccessActive: vi.fn(async () => null),
}));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({ applyRateLimit: vi.fn(async () => null), RATE_LIMITS: { publishExisting: {} } }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), generateLogId: vi.fn(() => 'log-1') },
}));
vi.mock('@/lib/analytics', () => ({ trackApiEvent: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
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
  loadReadyVideoUpload: vi.fn(async () => ({
    id: UPLOAD_ID,
    declared_content_type: 'video/mp4',
    detected_content_type: 'video/mp4',
    size_bytes: 3,
  })),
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
  stageSlotMedia: vi.fn(async () => ({ media: { kind: 'upload', ref: UPLOAD_ID, refs: [UPLOAD_ID], contentType: 'video/mp4', storedImagePath: null } })),
}));
vi.mock('../asap', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../asap')>()),
  publishExistingMediaAsap: vi.fn(async () => NextResponse.json({ success: true, mode: 'asap' })),
}));
vi.mock('../asap-queue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../asap-queue')>()),
  replayAsapQueue: vi.fn(async () => null),
  scheduleAsapQueue: vi.fn(async () => NextResponse.json({ success: true, mode: 'asap', status: 'queued' })),
}));
vi.mock('../near-duplicate-copy', () => ({ nearDuplicateCopyWarning: vi.fn() }));

import { POST } from '../route';
import { publishExistingMediaAsap } from '../asap';
import { scheduleAsapQueue, replayAsapQueue } from '../asap-queue';
import { nearDuplicateCopyWarning } from '../near-duplicate-copy';
import { replaySchedule } from '../replay';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const USER_ID = 'user-1';
const UPLOAD_ID = '22222222-2222-4222-8222-222222222222';
const PERSONA_ID = '33333333-3333-4333-8333-333333333333';
const COPY_WARNING = {
  code: 'NEAR_DUPLICATE_COPY' as const,
  similarPost: { id: 'slot-old', title: 'Porto walk', similarity: 0.82 },
};

function maybeSingleData(table: string): unknown {
  if (table === 'video_uploads') {
    return { detected_content_type: 'video/mp4', declared_content_type: 'video/mp4', size_bytes: 1024 };
  }
  return { ai_label: false };
}

function fakeSupabase(events: string[]) {
  const insert = (table: string) =>
    vi.fn(() => {
      events.push(`insert:${table}`);
      if (table === 'schedules') return Promise.resolve({ error: null });
      return {
        select: vi.fn(async () => ({
          data: [{ id: 'slot-new', slot_at: '2026-12-02T10:00:00.000Z', title: 'Porto walk', status: 'ready' }],
          error: null,
        })),
      };
    });
  const query = (table: string) => {
    const builder: Record<string, unknown> = {};
    builder.select = vi.fn(() => builder);
    builder.eq = vi.fn(() => builder);
    builder.in = vi.fn(() => builder);
    builder.order = vi.fn(() => builder);
    builder.limit = vi.fn(() => builder);
    builder.maybeSingle = vi.fn(async () => ({ data: maybeSingleData(table), error: null }));
    builder.maybeSingle = vi.fn(async () => ({
      data:
        table === 'video_uploads'
          ? { declared_content_type: 'video/mp4', detected_content_type: 'video/mp4', size_bytes: 3 }
          : maybeSingleData(table),
      error: null,
    }));
    const rows: Record<string, unknown[]> = {
      personas: [{ id: PERSONA_ID, user_id: USER_ID }],
      persona_default_accounts: [{ persona_id: PERSONA_ID, provider: 'youtube', provider_account_id: 'UC1' }],
    };
    builder.then = (resolve: (value: unknown) => void) =>
      resolve({ data: rows[table] ?? [], error: null });
    return builder;
  };
  return {
    rpc: vi.fn(async (fn: string) => ({ data: fn === 'claim_publish_ledger' ? { outcome: 'claimed' } : 0, error: null })),
    from: vi.fn((table: string) => ({ insert: insert(table), select: query(table).select })),
  };
}

function body(mode: 'scheduled' | 'asap'): Record<string, unknown> {
  const publishAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
  publishAt.setUTCSeconds(0, 0);
  return {
    media: { kind: 'upload', uploadId: UPLOAD_ID },
    title: 'Porto walk',
    description: 'Walking the riverside at dawn.',
    personaId: PERSONA_ID,
    publishing: {
      mode,
      providers: ['youtube'],
      accounts: { youtube: ['UC1'] },
      ...(mode === 'scheduled' ? { schedule: { publishAt: publishAt.toISOString(), timezone: 'UTC' } } : {}),
    },
    tags: ['porto'],
    privacyStatus: 'public',
    firstComment: 'Link in bio',
    ...(mode === 'scheduled' ? { idempotencyKey: 'key-scheduled' } : {}),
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

function authAs(auth: Record<string, unknown>): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: USER_ID, accessToken: 't', ...auth }, error: null } as never);
}

let events: string[];

beforeEach(() => {
  vi.clearAllMocks();
  events = [];
  vi.unstubAllEnvs();
  authAs({});
  vi.mocked(createSupabaseServiceClient).mockReturnValue(fakeSupabase(events) as never);
  vi.mocked(nearDuplicateCopyWarning).mockImplementation(async () => {
    events.push('copy-check');
    return COPY_WARNING;
  });
});

describe('POST /api/media/publish-existing near-duplicate copy warning', () => {
  it('still schedules the post and returns the warning, checked before the new slot exists', async () => {
    const response = await post(body('scheduled'));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      mode: 'scheduled',
      slots: [{ id: 'slot-new' }],
      warnings: [COPY_WARNING],
    });
    expect(events).toEqual(['copy-check', 'insert:schedules', 'insert:scheduled_posts']);
    expect(nearDuplicateCopyWarning).toHaveBeenCalledWith(
      expect.anything(),
      {
        userId: USER_ID,
        personaId: PERSONA_ID,
        title: 'Porto walk',
        description: 'Walking the riverside at dawn.',
        excludeScheduleId: expect.any(String),
      },
    );
  });

  it('returns no warnings when the copy is new', async () => {
    vi.mocked(nearDuplicateCopyWarning).mockResolvedValue(null);

    const response = await post(body('scheduled'));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.not.toHaveProperty('warnings');
  });

  it('checks the copy within the named persona for an API key', async () => {
    authAs({ isApiKey: true, keyId: 'key-1' });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(fakeSupabase(events) as never);

    await post(body('scheduled'));

    expect(nearDuplicateCopyWarning).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userId: USER_ID, personaId: PERSONA_ID }),
    );
  });

  it('passes the warning to the publish-now path', async () => {
    await post(body('asap'));

    expect(publishExistingMediaAsap).toHaveBeenCalledWith(expect.objectContaining({ copyWarning: COPY_WARNING }), expect.objectContaining({ partitions: expect.any(Map) }));
  });

  it('passes the warning to the queued publish path', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
    authAs({ isApiKey: true, keyId: 'key-1' });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(fakeSupabase(events) as never);

    await post(body('asap'));

    expect(scheduleAsapQueue).toHaveBeenCalledWith(expect.objectContaining({ copyWarning: COPY_WARNING }), expect.any(String));
  });

  it('passes the warning to the scheduled replay so a retry keeps it', async () => {
    await post(body('scheduled'));

    expect(replaySchedule).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      USER_ID,
      'POST /api/media/publish-existing',
      null,
      COPY_WARNING,
    );
  });

  it('passes the warning to the queue replay so a retry keeps it', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
    authAs({ isApiKey: true, keyId: 'key-1' });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(fakeSupabase(events) as never);

    await post(body('asap'));

    expect(replayAsapQueue).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(String),
      USER_ID,
      'POST /api/media/publish-existing',
      COPY_WARNING,
    );
  });
});
