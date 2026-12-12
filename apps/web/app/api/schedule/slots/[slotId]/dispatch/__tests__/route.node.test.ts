import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(() => 'log-id'), warn: vi.fn(() => 'log-id'), info: vi.fn(() => 'log-id') },
}));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({})) }));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn().mockResolvedValue(null) };
});
vi.mock('@/lib/dispatch/config', () => ({ isWakeupDispatch: vi.fn(() => true) }));
vi.mock('@/lib/dispatch/dispatch', () => ({ syncSlotDispatch: vi.fn(async () => 'scheduled') }));
vi.mock('@/app/api/schedule/slots/[slotId]/owned-slot', () => ({ loadOwnedSlot: vi.fn() }));

import { POST } from '../route';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { isWakeupDispatch } from '@/lib/dispatch/config';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { loadOwnedSlot } from '@/app/api/schedule/slots/[slotId]/owned-slot';
import { apiErrorResponse } from '@/lib/api-error';

const USER_ID = 'user-1';
const SLOT_ID = '872827cb-6345-45b8-8153-60924092a648';

function post(slotId = SLOT_ID): Promise<Response> {
  return POST(new Request(`https://example.com/api/schedule/slots/${slotId}/dispatch`, { method: 'POST' }), {
    params: Promise.resolve({ slotId }),
  });
}

function mockSession(status = 'ready'): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token', isApiKey: false, isOAuth: false },
    error: null,
  } as never);
  vi.mocked(createSupabaseServerClient).mockResolvedValue({} as never);
  vi.mocked(loadOwnedSlot).mockResolvedValue({
    slot: { id: SLOT_ID, status },
    schedule: { id: 's1', user_id: USER_ID },
    publishMode: 'scheduled',
  } as never);
}

describe('POST /api/schedule/slots/[slotId]/dispatch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(applyRateLimit).mockResolvedValue(null);
    vi.mocked(isWakeupDispatch).mockReturnValue(true);
    vi.mocked(syncSlotDispatch).mockResolvedValue('scheduled');
  });

  it('returns 401 without a session', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: apiErrorResponse(401, 'Authentication required.'),
    } as never);

    const response = await post();

    expect(response.status).toBe(401);
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });

  it('sets the alarm again through the slot write budget and reports it', async () => {
    mockSession();

    const response = await post();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, scheduled: true });
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.slotWrite, USER_ID);
    expect(syncSlotDispatch).toHaveBeenCalledWith(SLOT_ID);
  });

  it('returns 404 for a slot the caller does not own', async () => {
    mockSession();
    vi.mocked(loadOwnedSlot).mockResolvedValue({ error: apiErrorResponse(404, 'Slot not found.') } as never);

    const response = await post();

    expect(response.status).toBe(404);
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });

  it('returns 404 for a slot id that is not a uuid', async () => {
    mockSession();

    const response = await post('not-a-uuid');

    expect(response.status).toBe(404);
    expect(loadOwnedSlot).not.toHaveBeenCalled();
  });

  it('refuses to arm a slot that has no alarm to set', async () => {
    for (const status of ['published', 'awaiting_approval', 'cancelled', 'expired', 'failed']) {
      mockSession(status);

      const response = await post();

      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ success: false, error: expect.stringContaining(status) });
    }
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });

  it('answers 409 in interval mode, where the internal scheduler publishes the post', async () => {
    mockSession();
    vi.mocked(isWakeupDispatch).mockReturnValue(false);

    const response = await post();

    expect(response.status).toBe(409);
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });

  it('answers 502 when the Worker cannot be reached, so the notice stays up', async () => {
    mockSession();
    vi.mocked(syncSlotDispatch).mockResolvedValue('failed');

    const response = await post();

    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ success: false });
  });

  it('answers 409 when the slot has no wake-up time to set', async () => {
    mockSession();
    vi.mocked(syncSlotDispatch).mockResolvedValue('cancelled');

    const response = await post();

    expect(response.status).toBe(409);
  });

  it('answers 429 once the slot write budget is spent', async () => {
    mockSession();
    vi.mocked(applyRateLimit).mockResolvedValueOnce(
      NextResponse.json({ success: false, errorType: 'RATE_LIMITED' }, { status: 429 }),
    );

    const response = await post();

    expect(response.status).toBe(429);
    expect(syncSlotDispatch).not.toHaveBeenCalled();
  });

  it('uses the service client for an API-key caller and never the cookie session client', async () => {
    mockSession();
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true },
      error: null,
    } as never);

    const response = await post();

    expect(response.status).toBe(200);
    expect(createSupabaseServiceClient).toHaveBeenCalled();
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });
});
