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
vi.mock('@/lib/native/sync-actions', () => ({ resyncNativeOnSlot: vi.fn(async () => null) }));
vi.mock('@/app/api/schedule/slots/[slotId]/owned-slot', () => ({ loadOwnedSlot: vi.fn() }));

import { POST } from '../route';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { resyncNativeOnSlot } from '@/lib/native/sync-actions';
import { loadOwnedSlot } from '@/app/api/schedule/slots/[slotId]/owned-slot';
import { apiErrorResponse } from '@/lib/api-error';

const USER_ID = 'user-1';
const SLOT_ID = '872827cb-6345-45b8-8153-60924092a648';

function post(body: unknown, slotId = SLOT_ID): Promise<Response> {
  return POST(
    new Request(`https://example.com/api/schedule/slots/${slotId}/native/resync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ slotId }) },
  );
}

function mockSession(): void {
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'token', isApiKey: false, isOAuth: false },
    error: null,
  } as never);
  vi.mocked(createSupabaseServerClient).mockResolvedValue({} as never);
  vi.mocked(loadOwnedSlot).mockResolvedValue({
    slot: { id: SLOT_ID },
    schedule: { id: 's1', user_id: USER_ID },
    publishMode: 'scheduled',
  } as never);
}

describe('POST /api/schedule/slots/[slotId]/native/resync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(applyRateLimit).mockResolvedValue(null);
  });

  it('returns 401 without a session', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: null,
      error: apiErrorResponse(401, 'Authentication required.'),
    } as never);

    const response = await post({ provider: 'youtube', accountId: 'acct-1' });

    expect(response.status).toBe(401);
    expect(resyncNativeOnSlot).not.toHaveBeenCalled();
  });

  it('rejects an unknown network with 400 before it touches the slot', async () => {
    mockSession();

    const response = await post({ provider: 'instagram', accountId: 'acct-1' });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ success: false });
    expect(loadOwnedSlot).not.toHaveBeenCalled();
    expect(resyncNativeOnSlot).not.toHaveBeenCalled();
  });

  it('rejects an empty accountId with 400', async () => {
    mockSession();

    const response = await post({ provider: 'youtube' });

    expect(response.status).toBe(400);
    expect(resyncNativeOnSlot).not.toHaveBeenCalled();
  });

  it('rejects a body that is not JSON with 400', async () => {
    mockSession();

    const response = await post('not json');

    expect(response.status).toBe(400);
    expect(resyncNativeOnSlot).not.toHaveBeenCalled();
  });

  it('returns 404 for a slot the caller does not own', async () => {
    mockSession();
    vi.mocked(loadOwnedSlot).mockResolvedValue({
      error: apiErrorResponse(404, 'Slot not found.'),
    } as never);

    const response = await post({ provider: 'youtube', accountId: 'acct-1' });

    expect(response.status).toBe(404);
    expect(resyncNativeOnSlot).not.toHaveBeenCalled();
  });

  it('returns 404 for a slot id that is not a uuid', async () => {
    mockSession();

    const response = await post({ provider: 'youtube', accountId: 'acct-1' }, 'not-a-uuid');

    expect(response.status).toBe(404);
    expect(loadOwnedSlot).not.toHaveBeenCalled();
  });

  it('resyncs the account through the slot write budget and returns success', async () => {
    mockSession();

    const response = await post({ provider: 'youtube', accountId: 'acct-1' });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(applyRateLimit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.slotWrite, USER_ID);
    expect(resyncNativeOnSlot).toHaveBeenCalledWith('POST /api/schedule/slots/[slotId]/native/resync', SLOT_ID, USER_ID, {
      provider: 'youtube',
      accountId: 'acct-1',
    });
  });

  it('passes the refusal of the network back to the caller', async () => {
    mockSession();
    vi.mocked(resyncNativeOnSlot).mockResolvedValueOnce(
      NextResponse.json({ success: false, error: 'The scheduled post is still live on YouTube' }, { status: 409 }),
    );

    const response = await post({ provider: 'youtube', accountId: 'acct-1' });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'The scheduled post is still live on YouTube' });
  });

  it('answers 429 once the slot write budget is spent', async () => {
    mockSession();
    vi.mocked(applyRateLimit).mockResolvedValueOnce(
      NextResponse.json({ success: false, errorType: 'RATE_LIMITED' }, { status: 429 }),
    );

    const response = await post({ provider: 'youtube', accountId: 'acct-1' });

    expect(response.status).toBe(429);
    expect(resyncNativeOnSlot).not.toHaveBeenCalled();
  });

  it('uses the service client for an API-key caller and never the cookie session client', async () => {
    mockSession();
    vi.mocked(requireSupabaseSession).mockResolvedValue({
      auth: { userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true },
      error: null,
    } as never);

    const response = await post({ provider: 'youtube', accountId: 'acct-1' });

    expect(response.status).toBe(200);
    expect(createSupabaseServiceClient).toHaveBeenCalled();
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });
});
