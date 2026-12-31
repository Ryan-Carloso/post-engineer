import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@/lib/request-auth', () => ({
  requireWebSession: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(() => 'log-id'), warn: vi.fn(() => 'log-id'), info: vi.fn(() => 'log-id') },
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn().mockResolvedValue(null) };
});

import { POST } from '../route';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { logger } from '@/lib/logger';
import { requireWebSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const SLOT_ID = '872827cb-6345-45b8-8153-60924092a648';
const SLOT_ID_2 = '872827cb-6345-45b8-8153-60924092a649';

const ITEMS = [
  { slotId: SLOT_ID, provider: 'youtube', accountId: 'a', code: 'upload_limit' },
  { slotId: SLOT_ID, provider: 'bluesky', accountId: 'b', code: 'retries_exhausted' },
  { slotId: SLOT_ID_2, provider: 'slot', accountId: '', code: 'slot_failed' },
];

interface MockState {
  ownedIds: string[];
  slotError: { message: string } | null;
  upsertError: { message: string } | null;
  upsertCalls: Array<{ rows: unknown; options: Record<string, unknown> }>;
  ownershipQueries: number;
  ownerFilters: Array<[string, unknown]>;
}

function mockClient(state: MockState) {
  return {
    from: vi.fn((table: string) => {
      if (table === 'scheduled_posts') {
        state.ownershipQueries += 1;
        const chain: Record<string, unknown> = {};
        Object.assign(chain, {
          select: vi.fn(() => chain),
          in: vi.fn(() => chain),
          eq: vi.fn((column: string, value: unknown) => {
            state.ownerFilters.push([column, value]);
            return chain;
          }),
          then: (resolve: (value: unknown) => void) => {
            resolve({
              data: state.slotError === null ? state.ownedIds.map((id) => ({ id })) : null,
              error: state.slotError,
            });
          },
        });
        return chain;
      }
      return {
        upsert: vi.fn(async (rows: unknown, options: Record<string, unknown>) => {
          if (state.upsertError === null) state.upsertCalls.push({ rows, options });
          return { error: state.upsertError };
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

async function dismissBatch(body: unknown): Promise<Response> {
  return POST(
    new Request('https://example.com/api/schedule/attention/dismiss-batch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

describe('POST /api/schedule/attention/dismiss-batch', () => {
  let state: MockState;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(applyRateLimit).mockResolvedValue(null);
    state = { ownedIds: [SLOT_ID, SLOT_ID_2], slotError: null, upsertError: null, upsertCalls: [], ownershipQueries: 0, ownerFilters: [] };
    vi.mocked(createSupabaseServiceClient).mockReturnValue(mockClient(state) as never);
    mockSession({});
  });

  it('persists every item in ONE ownership query and ONE upsert under the batch rate-limit profile', async () => {
    const response = await dismissBatch({ items: ITEMS });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(applyRateLimit).toHaveBeenCalledWith(expect.anything(), RATE_LIMITS.attentionDismissBatch, USER_ID);
    expect(RATE_LIMITS.attentionDismissBatch.name).toBe('attention-dismiss-batch');
    expect(state.ownershipQueries).toBe(1);
    expect(state.ownerFilters).toEqual([['user_id', USER_ID]]);
    expect(state.upsertCalls).toEqual([
      {
        rows: [
          { user_id: USER_ID, slot_id: SLOT_ID, provider: 'youtube', account_id: 'a', code: 'upload_limit' },
          { user_id: USER_ID, slot_id: SLOT_ID, provider: 'bluesky', account_id: 'b', code: 'retries_exhausted' },
          { user_id: USER_ID, slot_id: SLOT_ID_2, provider: 'slot', account_id: '', code: 'slot_failed' },
        ],
        options: { onConflict: 'user_id,slot_id,provider,account_id,code', ignoreDuplicates: true },
      },
    ]);
  });

  it('rejects API-key callers because requireWebSession refuses them', async () => {
    mockSession(null);
    const response = await dismissBatch({ items: ITEMS });
    expect(response.status).toBe(403);
    expect(state.upsertCalls).toEqual([]);
  });

  it('returns 404 and stores nothing when any slot belongs to another user', async () => {
    state.ownedIds = [SLOT_ID];
    const response = await dismissBatch({ items: ITEMS });
    expect(response.status).toBe(404);
    expect(state.upsertCalls).toEqual([]);
  });

  it('returns 404 for a non-uuid slot id and stores nothing', async () => {
    const response = await dismissBatch({ items: [{ slotId: 'not-a-uuid', provider: 'youtube', accountId: 'a', code: 'upload_limit' }] });
    expect(response.status).toBe(404);
    expect(state.upsertCalls).toEqual([]);
  });

  it('rejects an item without a failure code', async () => {
    const response = await dismissBatch({ items: [{ slotId: SLOT_ID, provider: 'youtube', accountId: 'a' }] });
    expect(response.status).toBe(400);
    expect(state.upsertCalls).toEqual([]);
  });

  it('rejects an empty items list', async () => {
    const response = await dismissBatch({ items: [] });
    expect(response.status).toBe(400);
    expect(state.upsertCalls).toEqual([]);
  });

  it('rejects more than 200 items', async () => {
    const items = Array.from({ length: 201 }, () => ITEMS[0]);
    const response = await dismissBatch({ items });
    expect(response.status).toBe(400);
    expect(state.upsertCalls).toEqual([]);
  });

  it('rejects an item with an extra key', async () => {
    const response = await dismissBatch({ items: [{ ...ITEMS[0], extra: true }] });
    expect(response.status).toBe(400);
    expect(state.upsertCalls).toEqual([]);
  });

  it('answers 500 with the internal error code when the slot lookup fails', async () => {
    state.slotError = { message: 'db down' };
    const response = await dismissBatch({ items: ITEMS });
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('dismiss batch slot lookup failed'), expect.anything(), expect.objectContaining({ user_id: USER_ID }));
    expect(await response.json()).toMatchObject({ success: false, code: 'INTERNAL_ERROR' });
    expect(state.upsertCalls).toEqual([]);
  });

  it('answers 500 with the internal error code when the dismissal cannot be stored', async () => {
    state.upsertError = { message: 'db down' };
    const response = await dismissBatch({ items: ITEMS });
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('dismiss batch failed'), expect.anything(), expect.objectContaining({ user_id: USER_ID }));
    expect(await response.json()).toMatchObject({ success: false, code: 'INTERNAL_ERROR' });
  });

  it('returns the rate-limit answer untouched and stores nothing', async () => {
    vi.mocked(applyRateLimit).mockResolvedValue(
      NextResponse.json({ success: false, error: 'Too many requests.' }, { status: 429 }),
    );
    const response = await dismissBatch({ items: ITEMS });
    expect(response.status).toBe(429);
    expect(state.upsertCalls).toEqual([]);
  });
});
