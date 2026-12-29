import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(() => 'log-id'), warn: vi.fn(() => 'log-id'), info: vi.fn(() => 'log-id') },
}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));
vi.mock('@/lib/dispatch/dispatch', () => ({
  syncSlotDispatch: vi.fn(async () => 'scheduled'),
}));
vi.mock('@/lib/native/sync-actions', () => ({
  clearNativeOnReupload: vi.fn(async () => null),
}));
vi.mock('@/lib/access', () => ({
  assertAccessActive: vi.fn(async () => null),
}));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn().mockResolvedValue(null) };
});
const mockUpdateUpload = vi.fn();
const mockLoadReady = vi.fn();
const mockAssertFitsProviders = vi.fn();
vi.mock('@/lib/videos/signed-upload', () => ({
  assertUploadFitsProviders: (...args: unknown[]) => mockAssertFitsProviders(...args),
  createSupabaseVideoUploadStore: () => ({ updateUpload: mockUpdateUpload }),
  VideoUploadError: class VideoUploadError extends Error {
    status: number;
    code: string;
    constructor(message: string, status: number, code: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  },
}));
vi.mock('@/app/api/media/publish-existing/media-resolve', () => ({
  loadReadyVideoUpload: (...args: unknown[]) => mockLoadReady(...args),
  ExistingMediaError: class ExistingMediaError extends Error {
    status = 409;
    code = 'VIDEO_UPLOAD_CONSUMED';
    constructor(message = 'consumed') {
      super(message);
    }
  },
}));

import { POST } from '../route';
import { RetrySlotResponseSchema } from '@/lib/contracts/schedule';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ExistingMediaError } from '@/app/api/media/publish-existing/media-resolve';
import { VideoUploadError } from '@/lib/videos/signed-upload';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { clearNativeOnReupload } from '@/lib/native/sync-actions';

const USER_ID = 'user-1';
const SLOT_ID = '872827cb-6345-45b8-8153-60924092a648';
const UPLOAD_ID = '22222222-2222-4222-8222-222222222222';

const failedSlot = {
  id: SLOT_ID,
  schedule_id: 's1',
  status: 'failed',
  title: 't',
  description: 'A description',
  slot_at: '2030-06-01T10:00:00.000Z',
  media_ref: 'old-upload',
  media_kind: 'upload',
  youtube_tags: null,
  youtube_privacy: null,
};
const schedule = {
  id: 's1',
  user_id: USER_ID,
  persona_id: 'p1',
  publish_mode: 'scheduled',
  providers: ['instagram'],
  instagram_account_ids: ['ig-1'],
};
const personaAccounts = [{ provider: 'instagram', provider_account_id: 'ig-1' }];

function mockClient(
  options: {
    slot?: unknown;
    schedule?: unknown;
    updateConflict?: boolean;
    uploadScheduled?: boolean;
    updateError?: unknown;
  } = {},
) {
  const calls: { table: string; op: string; args: unknown[] }[] = [];
  const makeChain = (table: string) => {
    const chain: Record<string, unknown> = {};
    const track = (op: string) =>
      vi.fn((...args: unknown[]) => {
        calls.push({ table, op, args });
        return chain;
      });
    Object.assign(chain, {
      select: track('select'),
      eq: track('eq'),
      neq: track('neq'),
      in: track('in'),
      limit: track('limit'),
      contains: track('contains'),
      update: track('update'),
      single: vi.fn(async () => {
        const sawUpdate = calls.some((c) => c.table === 'scheduled_posts' && c.op === 'update');
        if (sawUpdate && options.updateConflict) {
          return { data: null, error: { code: 'PGRST116' } };
        }
        if (sawUpdate && options.updateError !== undefined) {
          return { data: null, error: options.updateError };
        }
        if (sawUpdate) return { data: { id: SLOT_ID }, error: null };
        if (table === 'scheduled_posts') {
          const slot = 'slot' in options ? options.slot : failedSlot;
          return slot === null ? { data: null, error: { code: 'PGRST116' } } : { data: slot, error: null };
        }
        return { data: null, error: { code: 'PGRST116' } };
      }),
      maybeSingle: vi.fn(async () => {
        if (table === 'schedules') {
          return { data: 'schedule' in options ? options.schedule : schedule, error: null };
        }
        if (table === 'video_uploads') {
          return {
            data: { declared_content_type: 'video/mp4', detected_content_type: null, size_bytes: 1024 },
            error: null,
          };
        }
        return { data: null, error: null };
      }),
      then: (resolve: (value: { data: unknown; error: null }) => unknown) => {
        let data: unknown[] = [];
        if (table === 'persona_default_accounts') {
          data = personaAccounts;
        } else if (table === 'scheduled_posts' && options.uploadScheduled === true) {
          data = [{ id: 'other-slot' }];
        }
        resolve({ data, error: null });
      },
    });
    return chain;
  };
  const from = vi.fn((table: string) => makeChain(table));
  return { from, calls };
}

function mockAuth() {
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true },
    error: null,
  } as never);
}

async function replaceMedia(slotId: string, body: unknown): Promise<Response> {
  return POST(
    new Request(`https://example.com/api/schedule/slots/${slotId}/replace-media`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ slotId }) },
  );
}

describe('POST /api/schedule/slots/[slotId]/replace-media', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth();
    mockLoadReady.mockResolvedValue({
      id: UPLOAD_ID,
      declared_content_type: 'video/mp4',
      detected_content_type: null,
    });
    mockUpdateUpload.mockResolvedValue(true);
  });

  it('binds a new upload to a failed slot and returns ready', async () => {
    const client = mockClient();
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(RetrySlotResponseSchema.parse(body)).toEqual({ success: true, status: 'ready' });
    const patch = client.calls.find((c) => c.op === 'update' && c.table === 'scheduled_posts')?.args?.[0];
    expect(patch).toMatchObject({
      media_kind: 'upload',
      media_ref: UPLOAD_ID,
      media_refs: [UPLOAD_ID],
      status: 'ready',
      error: null,
      publish_attempts: 0,
    });
    expect(patch).not.toHaveProperty('thumbnail_upload_id');
    expect(syncSlotDispatch).toHaveBeenCalledWith(SLOT_ID);
  });

  it('removes the scheduled item on the network before the new media is bound', async () => {
    const client = mockClient();
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
    let updatesWhenCleared = -1;
    vi.mocked(clearNativeOnReupload).mockImplementationOnce(async () => {
      updatesWhenCleared = client.calls.filter((call) => call.op === 'update').length;
      return null;
    });

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(200);
    expect(clearNativeOnReupload).toHaveBeenCalledWith(
      'POST /api/schedule/slots/[slotId]/replace-media',
      SLOT_ID,
      USER_ID,
    );
    expect(updatesWhenCleared).toBe(0);
  });

  it('refuses the replacement while the old item is still live on the network', async () => {
    const client = mockClient();
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
    vi.mocked(clearNativeOnReupload).mockResolvedValueOnce(
      NextResponse.json({ success: false, error: 'still live on YouTube' }, { status: 409 }),
    );

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(409);
    expect(client.calls.some((call) => call.op === 'update')).toBe(false);
  });

  it('keeps the custom thumbnail when replacing the media', async () => {
    const client = mockClient({ slot: { ...failedSlot, thumbnail_upload_id: 'thumb-1' } });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(200);
    const patch = client.calls.find((c) => c.op === 'update' && c.table === 'scheduled_posts')?.args?.[0] as Record<
      string,
      unknown
    >;
    expect(patch).not.toHaveProperty('thumbnail_upload_id');
  });

  it('bases the upload expiry on now when the slot time is in the past', async () => {
    const client = mockClient({ slot: { ...failedSlot, slot_at: '2020-01-01T00:00:00.000Z' } });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(200);
    const expiresAt = (mockUpdateUpload.mock.calls[0]?.[2] as { expires_at: string }).expires_at;
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
  });

  it('refuses an image upload the slot networks cannot publish, without binding it', async () => {
    const client = mockClient();
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockLoadReady.mockResolvedValue({
      id: UPLOAD_ID,
      declared_content_type: 'image/jpeg',
      detected_content_type: 'image/jpeg',
    });
    mockAssertFitsProviders.mockImplementationOnce(() => {
      throw new VideoUploadError('This upload is an image.', 400, 'IMAGE_PROVIDER_UNSUPPORTED');
    });

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(400);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('IMAGE_PROVIDER_UNSUPPORTED');
    expect(mockAssertFitsProviders).toHaveBeenCalledWith(
      expect.objectContaining({ id: UPLOAD_ID, detected_content_type: 'image/jpeg' }),
      ['instagram'],
    );
    expect(mockUpdateUpload).not.toHaveBeenCalled();
    expect(client.calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('returns 409 for a slot that is not failed or expired', async () => {
    const client = mockClient({ slot: { ...failedSlot, status: 'ready' } });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(409);
    const body = (await response.json()) as { code?: string; reachableByOperation?: string[] };
    expect(body.code).toBe('SLOT_NOT_REPLACEABLE');
    expect(body.reachableByOperation).toEqual(['publishing', 'expired']);
    expect(client.calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('returns 409 without consuming the upload when the post plan is incomplete', async () => {
    const client = mockClient({ slot: { ...failedSlot, description: null } });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(409);
    expect(mockLoadReady).not.toHaveBeenCalled();
    expect(mockUpdateUpload).not.toHaveBeenCalled();
    expect(client.calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('returns 409 when the upload was already consumed by another post', async () => {
    const client = mockClient();
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockLoadReady.mockRejectedValue(new ExistingMediaError('This upload was already used.', 409, 'VIDEO_UPLOAD_CONSUMED'));

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(409);
    expect(client.calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('returns 409 when the upload cannot be extended to the slot time', async () => {
    const client = mockClient();
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    mockUpdateUpload.mockResolvedValue(false);

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(409);
    expect(client.calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('returns 409 when the upload already backs another live slot', async () => {
    const client = mockClient({ uploadScheduled: true });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(409);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('VIDEO_UPLOAD_SCHEDULED');
    expect(mockLoadReady).not.toHaveBeenCalled();
    expect(client.calls.some((c) => c.op === 'update')).toBe(false);
  });

  it('maps the upload slot-reference unique violation to 409', async () => {
    const client = mockClient({
      updateError: {
        code: '23505',
        message: 'duplicate key value violates unique constraint "scheduled_posts_upload_media_ref_key"',
      },
    });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(409);
    const body = (await response.json()) as { code?: string };
    expect(body.code).toBe('VIDEO_UPLOAD_SCHEDULED');
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });

  it('returns 409 when the slot changed before the update', async () => {
    const client = mockClient({ updateConflict: true });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(409);
  });

  it('returns 500 when the update fails unexpectedly', async () => {
    const client = mockClient({ updateError: { code: 'XX000', message: 'boom' } });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await replaceMedia(SLOT_ID, { uploadId: UPLOAD_ID });

    expect(response.status).toBe(500);
  });

  it('returns 400 when uploadId is missing or invalid', async () => {
    const client = mockClient();
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    for (const body of [{}, { uploadId: 'not-a-uuid' }]) {
      const response = await replaceMedia(SLOT_ID, body);
      expect(response.status).toBe(400);
    }
    expect(client.calls.some((c) => c.op === 'update')).toBe(false);
  });
});