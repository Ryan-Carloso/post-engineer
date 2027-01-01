import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ session: vi.fn(), limit: vi.fn(), from: vi.fn(), rpc: vi.fn() }));

vi.mock('@/lib/request-auth', () => ({ requireWebSession: h.session }));
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: h.limit,
}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({ from: h.from, rpc: h.rpc }) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { RATE_LIMITS } from '@/lib/rate-limit';
import { POST } from '../route';

interface Key { user_id: string; revoked_at: string | null }
interface Token { user_id: string; client_id: string }

let keys: Key[];
let tokens: Token[];
let failing: string | null;

const OLD = '2026-01-01T00:00:00.000Z';

function query(table: string) {
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  let patch: Record<string, unknown> | null = null;
  let size = Number.POSITIVE_INFINITY;
  const answer = () => {
    if (failing === table) return { data: null, count: null, error: { message: 'down' } };
    const source: Array<Record<string, unknown>> = table === 'user_api_keys' ? (keys as never) : (tokens as never);
    const rows = source.filter((row) => filters.every((filter) => filter(row))).slice(0, size);
    if (patch !== null) for (const row of rows) Object.assign(row, patch);
    return { data: rows, count: rows.length, error: null };
  };
  const builder = {
    select: () => builder,
    update: (values: Record<string, unknown>) => {
      patch = values;
      return builder;
    },
    eq: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return builder;
    },
    is: (column: string, value: unknown) => {
      filters.push((row) => row[column] === value);
      return builder;
    },
    limit: (count: number) => {
      size = count;
      return builder;
    },
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
  };
  return builder;
}

const post = () => POST(new Request('https://x.test/api/account/revoke-access', { method: 'POST' }));

beforeEach(() => {
  vi.clearAllMocks();
  failing = null;
  keys = [
    { user_id: 'user-1', revoked_at: null },
    { user_id: 'user-1', revoked_at: null },
    { user_id: 'user-1', revoked_at: OLD },
    { user_id: 'user-2', revoked_at: null },
  ];
  tokens = [
    { user_id: 'user-1', client_id: 'app-a' },
    { user_id: 'user-1', client_id: 'app-a' },
    { user_id: 'user-1', client_id: 'app-b' },
    { user_id: 'user-2', client_id: 'app-a' },
  ];
  h.session.mockResolvedValue({ auth: { userId: 'user-1', accessToken: 't' }, error: null });
  h.limit.mockResolvedValue(null);
  h.from.mockImplementation(query);
  h.rpc.mockImplementation(async (_name: string, args: { p_user_id: string; p_client_id: string }) => {
    if (failing === 'rpc') return { data: null, error: { message: 'down' } };
    tokens = tokens.filter((token) => token.user_id !== args.p_user_id || token.client_id !== args.p_client_id);
    return { data: true, error: null };
  });
});

describe('POST /api/account/revoke-access', () => {
  it('ends every key and app of the signed-in user and of nobody else', async () => {
    const response = await post();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true, apiKeys: 2, apps: 2 });
    expect(keys).toEqual([
      { user_id: 'user-1', revoked_at: expect.any(String) },
      { user_id: 'user-1', revoked_at: expect.any(String) },
      { user_id: 'user-1', revoked_at: OLD },
      { user_id: 'user-2', revoked_at: null },
    ]);
    expect(tokens).toEqual([{ user_id: 'user-2', client_id: 'app-a' }]);
    expect(h.rpc).toHaveBeenCalledWith('disconnect_mcp_client', { p_user_id: 'user-1', p_client_id: 'app-b' });
  });

  it('reaches the apps past the first page of tokens', async () => {
    tokens = Array.from({ length: 1_200 }, (_value, index) => ({
      user_id: 'user-1',
      client_id: index < 700 ? 'app-a' : `app-${index}`,
    }));
    await expect((await post()).json()).resolves.toEqual({ success: true, apiKeys: 2, apps: 501 });
    expect(tokens).toEqual([]);
  });

  it('answers success with nothing to end', async () => {
    keys = [];
    tokens = [];
    await expect((await post()).json()).resolves.toEqual({ success: true, apiKeys: 0, apps: 0 });
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it.each(['user_api_keys', 'mcp_oauth_refresh_tokens', 'rpc'])('answers 500 when %s fails', async (part) => {
    failing = part;
    expect((await post()).status).toBe(500);
  });

  it('answers 500 instead of trying forever when an app stays signed in', async () => {
    h.rpc.mockResolvedValue({ data: false, error: null });
    expect((await post()).status).toBe(500);
    expect(h.rpc).toHaveBeenCalledTimes(2);
  });

  it('needs a confirmed web session', async () => {
    h.session.mockResolvedValue({ auth: null, error: NextResponse.json({}, { status: 401 }) });
    expect((await post()).status).toBe(401);
    expect(h.session).toHaveBeenCalledWith(expect.any(Request), { confirmSession: true });
    expect(h.from).not.toHaveBeenCalled();
  });

  it('is limited per user', async () => {
    h.limit.mockResolvedValue(NextResponse.json({}, { status: 429 }));
    expect((await post()).status).toBe(429);
    expect(h.limit).toHaveBeenCalledWith(expect.any(Request), RATE_LIMITS.accountRevokeAccess, 'user-1');
    expect(h.from).not.toHaveBeenCalled();
  });
});
