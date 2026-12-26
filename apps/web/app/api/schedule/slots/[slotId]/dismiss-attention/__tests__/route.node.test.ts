import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@/lib/request-auth', () => ({
  requireWebSession: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(() => 'log-id'), warn: vi.fn(() => 'log-id'), info: vi.fn(() => 'log-id') },
}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn().mockResolvedValue(null) };
});

import { POST } from '../route';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireWebSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const SLOT_ID = '872827cb-6345-45b8-8153-60924092a648';
const LEG = { provider: 'youtube', accountId: 'a', code: 'upload_limit' };

interface MockState {
  slot: { id: string } | null;
  upserted: Array<{ row: Record<string, unknown>; options: Record<string, unknown> }>;
}

function mockClient(state: MockState) {
  return {
    from: vi.fn((table: string) => {
      if (table === 'scheduled_posts') {
        const chain: Record<string, unknown> = {};
        Object.assign(chain, {
          select: vi.fn(() => chain),
          eq: vi.fn(() => chain),
          maybeSingle: vi.fn(async () => ({ data: state.slot, error: null })),
        });
        return chain;
      }
      return {
        upsert: vi.fn(async (row: Record<string, unknown>, options: Record<string, unknown>) => {
          state.upserted.push({ row, options });
          return { error: null };
        }),
      };
    }),
  };
}

function mockSession(auth: Record<string, unknown> | null, status = 403) {
  if (auth === null) {
    vi.mocked(requireWebSession).mockResolvedValue({
      auth: null,
      error: NextResponse.json({ success: false, error: 'Browser session required.' }, { status }),
    } as never);
    return;
  }
  vi.mocked(requireWebSession).mockResolvedValue({ auth: { userId: USER_ID, accessToken: 'x', ...auth }, error: null } as never);
}

async function dismiss(body: unknown, slotId = SLOT_ID): Promise<Response> {
  return POST(
    new Request(`https://example.com/api/schedule/slots/${slotId}/dismiss-attention`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ slotId }) },
  );
}

describe('POST /api/schedule/slots/[slotId]/dismiss-attention', () => {
  let state: MockState;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(applyRateLimit).mockResolvedValue(null);
    state = { slot: { id: SLOT_ID }, upserted: [] };
    vi.mocked(createSupabaseServerClient).mockResolvedValue(mockClient(state) as never);
    mockSession({});
  });

  it('persists a per-leg dismissal for the session user under the new rate-limit profile', async () => {
    const response = await dismiss(LEG);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(applyRateLimit).toHaveBeenCalledWith(expect.anything(), RATE_LIMITS.slotAttentionDismiss, USER_ID);
    expect(RATE_LIMITS.slotAttentionDismiss.name).toBe('slot-attention-dismiss');
    expect(state.upserted).toEqual([
      {
        row: { user_id: USER_ID, slot_id: SLOT_ID, provider: 'youtube', account_id: 'a', code: 'upload_limit' },
        options: { onConflict: 'user_id,slot_id,provider,account_id,code', ignoreDuplicates: true },
      },
    ]);
  });

  it('rejects API-key callers because requireWebSession refuses them', async () => {
    mockSession(null);
    const response = await dismiss(LEG);
    expect(response.status).toBe(403);
    expect(state.upserted).toEqual([]);
  });

  it('returns 404 and stores nothing when the slot belongs to another user', async () => {
    state.slot = null;
    const response = await dismiss(LEG);
    expect(response.status).toBe(404);
    expect(state.upserted).toEqual([]);
  });

  it('rejects a body without a failure code', async () => {
    const response = await dismiss({ provider: 'youtube', accountId: 'a' });
    expect(response.status).toBe(400);
    expect(state.upserted).toEqual([]);
  });

  it('returns 404 for a non-uuid slot id', async () => {
    const response = await dismiss(LEG, 'not-a-uuid');
    expect(response.status).toBe(404);
    expect(state.upserted).toEqual([]);
  });
});
