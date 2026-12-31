import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@/lib/request-auth', () => ({ requireWebSession: vi.fn() }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(() => 'log-id'), warn: vi.fn(() => 'log-id'), info: vi.fn(() => 'log-id') },
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn().mockResolvedValue(null) };
});

import { POST } from '../route';
import { requireWebSession } from '@/lib/request-auth';
import { applyRateLimit } from '@/lib/rate-limit';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const BODY = { provider: '3speak', accountId: 'hive-1', code: 'rc_quota', muted: true };
const DOWN = { message: 'db down' };

function fake({ accounts = [{ id: 'acc-1' }] as unknown[], accountError = null as unknown, writeError = null as unknown } = {}) {
  const filters: Record<string, unknown> = {};
  const upsert = vi.fn(async () => ({ error: writeError }));
  const remove = vi.fn(() => {
    const chain = {
      eq: (column: string, value: unknown) => { filters[column] = value; return chain; },
      then: (resolve: (value: unknown) => void) => resolve({ error: writeError }),
    };
    return chain;
  });
  const accountsChain = {
    select: () => accountsChain,
    eq: (column: string, value: unknown) => { filters[column] = value; return accountsChain; },
    limit: async () => ({ data: accountError === null ? accounts : null, error: accountError }),
  };
  const from = vi.fn((table: string) => (table === 'social_accounts' ? accountsChain : { upsert, delete: remove }));
  vi.mocked(createSupabaseServiceClient).mockReturnValue({ from } as never);
  return { upsert, remove, filters };
}

function send(body: unknown): Promise<Response> {
  return POST(new Request('https://example.com/api/schedule/attention/mute', { method: 'POST', body: JSON.stringify(body) }));
}

describe('POST /api/schedule/attention/mute', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireWebSession).mockResolvedValue({ auth: { userId: USER_ID, accessToken: 'x' }, error: null } as never);
  });

  it('stores the mute for an account the caller owns', async () => {
    const db = fake();
    expect((await send(BODY)).status).toBe(200);
    expect(db.filters).toEqual({ user_id: USER_ID, provider: '3speak', provider_account_id: 'hive-1' });
    expect(db.upsert).toHaveBeenCalledWith(
      { user_id: USER_ID, provider: '3speak', account_id: 'hive-1', code: 'rc_quota' },
      { onConflict: 'user_id,provider,account_id,code', ignoreDuplicates: true },
    );
  });

  it('removes only the caller mute, even when the account is gone', async () => {
    const db = fake({ accounts: [] });
    expect((await send({ ...BODY, muted: false })).status).toBe(200);
    expect(db.filters).toEqual({ user_id: USER_ID, provider: '3speak', account_id: 'hive-1', code: 'rc_quota' });
    expect(db.upsert).not.toHaveBeenCalled();
  });

  it('refuses an account the caller does not own', async () => {
    const db = fake({ accounts: [] });
    expect((await send(BODY)).status).toBe(404);
    expect(db.upsert).not.toHaveBeenCalled();
  });

  it.each([
    ['a failure that needs the owner', { ...BODY, code: 'token_expired' }],
    ['an unknown network', { ...BODY, provider: 'nope' }],
    ['a missing state', { provider: '3speak', accountId: 'hive-1', code: 'rc_quota' }],
    ['an extra key', { ...BODY, extra: 1 }],
    ['an empty body', null],
  ])('rejects %s', async (_name, body) => {
    const db = fake();
    expect((await send(body)).status).toBe(400);
    expect(db.upsert).not.toHaveBeenCalled();
  });

  it.each([
    ['the account lookup', BODY, { accountError: DOWN }],
    ['the mute', BODY, { writeError: DOWN }],
    ['the unmute', { ...BODY, muted: false }, { writeError: DOWN }],
  ])('answers 500 when %s fails', async (_name, body, options) => {
    fake(options);
    const response = await send(body);
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ code: 'INTERNAL_ERROR' });
  });

  it('refuses callers without a browser session and rate-limited ones', async () => {
    const db = fake();
    vi.mocked(applyRateLimit).mockResolvedValueOnce(NextResponse.json({}, { status: 429 }));
    expect((await send(BODY)).status).toBe(429);
    vi.mocked(requireWebSession).mockResolvedValue({ auth: null, error: NextResponse.json({}, { status: 403 }) } as never);
    expect((await send(BODY)).status).toBe(403);
    expect(db.upsert).not.toHaveBeenCalled();
  });
});
