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
vi.mock('../near-duplicate-copy', () => ({ nearDuplicateCopyWarning: vi.fn(async () => null) }));
vi.mock('@/lib/experiments/ab-claim', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/experiments/ab-claim')>()),
  checkExperimentClaim: vi.fn(),
}));

import { POST } from '../route';
import { checkExperimentClaim } from '@/lib/experiments/ab-claim';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const USER_ID = 'user-1';
const UPLOAD_ID = '22222222-2222-4222-8222-222222222222';
const PERSONA_ID = '33333333-3333-4333-8333-333333333333';
const ASSIGNMENT_ID = '44444444-4444-4444-8444-444444444444';
const ASSIGNMENT_KEY_VIOLATION = {
  code: '23505',
  message: 'duplicate key value violates unique constraint "scheduled_posts_experiment_assignment_id_key"',
};

function fakeSupabase(slotRows: Array<Record<string, unknown>>, slotError: unknown = null) {
  const insert = (table: string) =>
    vi.fn((rows: Array<Record<string, unknown>>) => {
      if (table === 'schedules') return Promise.resolve({ error: null });
      slotRows.push(...rows);
      return {
        select: vi.fn(async () => ({
          data: slotError === null ? [{ id: 'slot-new', slot_at: '2026-12-02T10:00:00.000Z', title: 'Porto walk', status: 'ready' }] : null,
          error: slotError,
        })),
      };
    });
  const query = (table: string) => {
    const builder: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'order', 'limit']) builder[method] = vi.fn(() => builder);
    builder.maybeSingle = vi.fn(async () => ({
      data:
        table === 'video_uploads'
          ? { detected_content_type: 'video/mp4', declared_content_type: 'video/mp4', size_bytes: 1024 }
          : { ai_label: false },
      error: null,
    }));
    builder.maybeSingle = vi.fn(async () => {
      if (table === 'video_uploads') {
        return { data: { declared_content_type: 'video/mp4', detected_content_type: 'video/mp4', size_bytes: 3 }, error: null };
      }
      return { data: { ai_label: false }, error: null };
    });
    const rows: Record<string, unknown[]> = {
      personas: [{ id: PERSONA_ID, user_id: USER_ID }],
      persona_default_accounts: [{ persona_id: PERSONA_ID, provider: 'youtube', provider_account_id: 'UC1' }],
    };
    builder.then = (resolve: (value: unknown) => void) => resolve({ data: rows[table] ?? [], error: null });
    return builder;
  };
  const remove = { eq: vi.fn(() => remove) };
  return {
    from: vi.fn((table: string) => ({ insert: insert(table), select: query(table).select, delete: vi.fn(() => remove) })),
  };
}

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const publishAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
  publishAt.setUTCSeconds(0, 0);
  return {
    media: { kind: 'upload', uploadId: UPLOAD_ID },
    title: 'Porto walk',
    description: 'Walking the riverside at dawn.',
    personaId: PERSONA_ID,
    publishing: {
      mode: 'scheduled',
      providers: ['youtube'],
      accounts: { youtube: ['UC1'] },
      schedule: { publishAt: publishAt.toISOString(), timezone: 'UTC' },
    },
    tags: ['porto'],
    privacyStatus: 'public',
    firstComment: 'Link in bio',
    idempotencyKey: 'key-experiment',
    experimentAssignmentId: ASSIGNMENT_ID,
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

let slotRows: Array<Record<string, unknown>>;

beforeEach(() => {
  vi.clearAllMocks();
  slotRows = [];
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: USER_ID, accessToken: 't' }, error: null } as never);
  vi.mocked(createSupabaseServiceClient).mockReturnValue(fakeSupabase(slotRows) as never);
  vi.mocked(checkExperimentClaim).mockResolvedValue({ ok: true });
});

describe('POST /api/media/publish-existing experiment assignment', () => {
  it('schedules the post carrying the assignment the server handed out', async () => {
    const response = await post(body());

    expect(response.status).toBe(200);
    expect(checkExperimentClaim).toHaveBeenCalledWith(expect.anything(), {
      userId: USER_ID,
      personaId: PERSONA_ID,
      assignmentId: ASSIGNMENT_ID,
      accountIds: { youtube: ['UC1'] },
    });
    expect(slotRows).toEqual([expect.objectContaining({ experiment_assignment_id: ASSIGNMENT_ID })]);
  });

  it('schedules without a test link and without a check when no assignment is claimed', async () => {
    const response = await post(body({ experimentAssignmentId: undefined }));

    expect(response.status).toBe(200);
    expect(checkExperimentClaim).not.toHaveBeenCalled();
    expect(slotRows).toEqual([expect.objectContaining({ experiment_assignment_id: null })]);
  });

  it('refuses a claim that does not match an open assignment before any row is written', async () => {
    vi.mocked(checkExperimentClaim).mockResolvedValue({ ok: false, status: 409, code: 'EXPERIMENT_ENDED', message: 'This test already ended.' });

    const response = await post(body());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ code: 'EXPERIMENT_ENDED', field: 'experimentAssignmentId' });
    expect(slotRows).toEqual([]);
  });

  it('answers 500 when the assignment cannot be read', async () => {
    vi.mocked(checkExperimentClaim).mockRejectedValue(new Error('db down'));

    const response = await post(body());

    expect(response.status).toBe(500);
    expect(slotRows).toEqual([]);
  });

  it('answers 409 when a concurrent post took the assignment first', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue(fakeSupabase(slotRows, ASSIGNMENT_KEY_VIOLATION) as never);

    const response = await post(body());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ code: 'EXPERIMENT_ASSIGNMENT_USED', field: 'experimentAssignmentId' });
  });

  it('refuses an assignment on an immediate publish', async () => {
    const payload = body({ idempotencyKey: undefined });
    const publishing = { mode: 'asap', providers: ['youtube'], accounts: { youtube: ['UC1'] } };

    const response = await post({ ...payload, publishing });

    expect(response.status).toBe(400);
    expect(checkExperimentClaim).not.toHaveBeenCalled();
  });
});
