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
vi.mock('@/lib/dispatch/media-expiry', () => ({
  syncSlotMediaExpiry: vi.fn(async () => 'scheduled'),
}));
vi.mock('@/lib/dispatch/dispatch', () => ({
  syncSlotDispatch: vi.fn(async () => 'scheduled'),
}));
vi.mock('@/lib/native/seed-wiring', () => ({
  seedNativeSlot: vi.fn(async () => 'seeded'),
}));
vi.mock('@/lib/access', () => ({
  assertAccessActive: vi.fn(async () => null),
}));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn().mockResolvedValue(null) };
});

import { POST } from '../route';
import { logger } from '@/lib/logger';
import { syncSlotMediaExpiry } from '@/lib/dispatch/media-expiry';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { seedNativeSlot } from '@/lib/native/seed-wiring';
import { RetrySlotResponseSchema } from '@/lib/contracts/schedule';
import { assertAccessActive } from '@/lib/access';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const USER_ID = 'user-1';
const SLOT_ID = '872827cb-6345-45b8-8153-60924092a648';

const failedSlot = {
  id: SLOT_ID,
  schedule_id: 's1',
  status: 'failed',
  title: 't',
  description: 'd',
  slot_at: '2026-11-30T10:00:00.000Z',
  media_ref: 'upload-1',
  media_kind: 'upload',
  media_content_type: 'video/mp4',
  first_comment: null,
  youtube_tags: null,
  youtube_privacy: null,
};
const schedule = {
  id: 's1',
  user_id: USER_ID,
  persona_id: 'p1',
  publish_mode: 'asap',
  providers: ['youtube'],
  youtube_account_ids: ['UC1'],
  pinterest_board_id: null,
};

function mockClient(options: { slot?: unknown; schedule?: unknown; rpcResult?: unknown; rpcError?: unknown } = {}) {
  const from = vi.fn((table: string) => {
    const chain: Record<string, unknown> = {};
    Object.assign(chain, {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      in: vi.fn(() => chain),
      single: vi.fn(async () => {
        const slot = 'slot' in options ? options.slot : failedSlot;
        return slot === null ? { data: null, error: { code: 'PGRST116' } } : { data: slot, error: null };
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
      then: (resolve: (value: unknown) => unknown) =>
        Promise.resolve({ data: [{ provider: 'youtube', provider_account_id: 'UC1' }], error: null }).then(resolve),
    });
    return chain;
  });
  const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({
    data: 'rpcResult' in options ? options.rpcResult : 'ok',
    error: options.rpcError ?? null,
  }));
  return { from, rpc };
}

function mockAuth(auth: Record<string, unknown>) {
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: USER_ID, accessToken: 'x', ...auth }, error: null } as never);
}

async function retry(slotId = SLOT_ID): Promise<Response> {
  return POST(new Request(`https://example.com/api/schedule/slots/${slotId}/retry`, { method: 'POST' }), {
    params: Promise.resolve({ slotId }),
  });
}

describe('POST /api/schedule/slots/[slotId]/retry', () => {
  let client: ReturnType<typeof mockClient>;

  beforeEach(() => {
    vi.clearAllMocks();
    client = mockClient();
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
    mockAuth({ isApiKey: true });
  });

  it('puts a failed slot back to ready through retry_failed_slot and answers the contract shape', async () => {
    const response = await retry();

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(RetrySlotResponseSchema.parse(body)).toEqual({ success: true, status: 'ready' });
    expect(client.rpc).toHaveBeenCalledWith('retry_failed_slot', {
      p_slot_id: SLOT_ID,
      p_user_id: USER_ID,
      p_now: expect.any(String),
    });
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.slotRetry, USER_ID);
    expect(syncSlotMediaExpiry).toHaveBeenCalledWith(SLOT_ID);
    expect(syncSlotDispatch).toHaveBeenCalledWith(SLOT_ID);
  });

  it('seeds the native upload step before it sets the slot alarm', async () => {
    expect((await retry()).status).toBe(200);

    const seed = vi.mocked(seedNativeSlot);
    expect(seed).toHaveBeenCalledWith(SLOT_ID);
    expect(seed.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(syncSlotDispatch).mock.invocationCallOrder[0] ?? 0);
  });

  it('moves no media alarm when the retry is refused', async () => {
    client = mockClient({ rpcResult: 'media_expired' });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    expect((await retry()).status).toBe(410);
    expect(syncSlotMediaExpiry).not.toHaveBeenCalled();
    expect(syncSlotDispatch).not.toHaveBeenCalled();
    expect(seedNativeSlot).not.toHaveBeenCalled();
  });

  it('returns 409 naming the description and never requeues a legacy slot without one', async () => {
    client = mockClient({ slot: { ...failedSlot, description: null } });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);

    const response = await retry();
    expect(response.status).toBe(409);
    const body = (await response.json()) as { code?: string; field?: string; error?: string };
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(body.field).toBe('description');
    expect(body.error).toContain('no video description');
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('uses the cookie client for a browser session and the service client only for the RPC', async () => {
    mockAuth({ isApiKey: false, isOAuth: false });

    expect((await retry()).status).toBe(200);
    expect(createSupabaseServerClient).toHaveBeenCalledTimes(1);
  });

  it('returns the rate-limit response before touching the slot', async () => {
    vi.mocked(applyRateLimit).mockResolvedValueOnce(NextResponse.json({ error: 'slow down' }, { status: 429 }));

    expect((await retry()).status).toBe(429);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('returns 404 for a malformed slot id', async () => {
    expect((await retry('not-a-slot')).status).toBe(404);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('returns 404 for a slot the caller does not own', async () => {
    client = mockClient({ slot: null });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    expect((await retry()).status).toBe(404);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('returns 404 for a slot outside the API key persona scope', async () => {
    mockAuth({ isApiKey: true, personaIds: ['other-persona'] });

    expect((await retry()).status).toBe(404);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('returns the access block for an owner without access', async () => {
    vi.mocked(assertAccessActive).mockResolvedValueOnce(NextResponse.json({ code: 'BETA_ACCESS_REQUIRED' }, { status: 402 }));

    expect((await retry()).status).toBe(402);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it('returns 409 SLOT_NOT_RETRYABLE when the slot is not failed (or lost a race under the lock)', async () => {
    client = mockClient({ rpcResult: 'not_retryable' });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await retry();
    expect(response.status).toBe(409);
    expect(((await response.json()) as { code?: string }).code).toBe('SLOT_NOT_RETRYABLE');
  });

  it('returns 410 MEDIA_EXPIRED when the media is gone', async () => {
    client = mockClient({ rpcResult: 'media_expired' });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await retry();
    expect(response.status).toBe(410);
    expect(((await response.json()) as { code?: string }).code).toBe('MEDIA_EXPIRED');
  });

  it('returns 404 when the slot disappeared before the lock', async () => {
    client = mockClient({ rpcResult: 'not_found' });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    expect((await retry()).status).toBe(404);
  });

  it('returns a logged 500 on an RPC error', async () => {
    const rpcError = { message: 'db down' };
    client = mockClient({ rpcError });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await retry();
    expect(response.status).toBe(500);
    expect(((await response.json()) as { code?: string }).code).toBe('INTERNAL_ERROR');
    expect(logger.error).toHaveBeenCalledWith('[api/schedule/slots] retry failed', rpcError, { slotId: SLOT_ID, userId: USER_ID });
  });

  it('returns a logged 500 on an unknown RPC result', async () => {
    client = mockClient({ rpcResult: 'surprise' });
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    expect((await retry()).status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith(
      '[api/schedule/slots] retry returned an unknown result',
      new Error('retry_failed_slot returned surprise'),
      { slotId: SLOT_ID },
    );
  });
});
