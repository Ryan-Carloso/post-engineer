import { NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  session: vi.fn(),
  from: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('@/lib/request-auth', () => ({ requireWebSession: h.session }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => ({ from: h.from, rpc: h.rpc }) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { GET } from '../route';
import { POST } from '../disconnect/route';

type Result = { data: unknown; error: unknown };
interface Read { table: string; ops: unknown[][] }

function mockReads(results: Record<string, Result>): Read[] {
  const reads: Read[] = [];
  h.from.mockImplementation((table: string) => {
    const read: Read = { table, ops: [] };
    reads.push(read);
    const builder: Record<string, unknown> = {
      then: (resolve: (value: Result) => unknown) => Promise.resolve(results[table]).then(resolve),
    };
    for (const op of ['select', 'eq', 'is', 'gt', 'in', 'order', 'limit']) {
      builder[op] = (...args: unknown[]) => {
        read.ops.push([op, ...args]);
        return builder;
      };
    }
    return builder;
  });
  return reads;
}

function list(): Promise<Response> {
  return GET(new Request('https://x.test/api/connected-apps'));
}

function disconnect(body: string): Promise<Response> {
  return POST(new Request('https://x.test/api/connected-apps/disconnect', { method: 'POST', body }));
}

beforeEach(() => {
  vi.clearAllMocks();
  h.session.mockResolvedValue({ auth: { userId: 'user-1', accessToken: 't' }, error: null });
});

describe('GET /api/connected-apps', () => {
  it('lists each active app of the signed-in user once, with its latest access and hosts', async () => {
    const reads = mockReads({
      mcp_oauth_refresh_tokens: {
        data: [
          { client_id: 'mcp_client_1', created_at: '2026-12-20T00:00:00Z' },
          { client_id: 'mcp_client_1', created_at: '2026-12-01T00:00:00Z' },
          { client_id: 'https://agent.example.com/client.json', created_at: '2026-11-01T00:00:00Z' },
          { client_id: 'mcp_client_gone', created_at: '2026-10-01T00:00:00Z' },
        ],
        error: null,
      },
      mcp_oauth_clients: {
        data: [
          {
            client_id: 'mcp_client_1',
            client_name: 'Chat\u202eGPT',
            redirect_uris: ['https://chatgpt.com/a', 'https://chatgpt.com/b', 'not a url'],
          },
        ],
        error: null,
      },
    });
    const response = await list();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      apps: [
        { clientId: 'mcp_client_1', name: 'ChatGPT', hosts: ['chatgpt.com'], lastAccessAt: '2026-12-20T00:00:00Z' },
        {
          clientId: 'https://agent.example.com/client.json',
          name: 'MCP client',
          hosts: ['agent.example.com'],
          lastAccessAt: '2026-11-01T00:00:00Z',
        },
        { clientId: 'mcp_client_gone', name: 'MCP client', hosts: [], lastAccessAt: '2026-10-01T00:00:00Z' },
      ],
    });
    expect(reads[0].ops).toContainEqual(['eq', 'user_id', 'user-1']);
    expect(reads[0].ops).toContainEqual(['is', 'consumed_at', null]);
    expect(reads[0].ops).toContainEqual(['gt', 'expires_at', expect.any(String)]);
  });

  it('answers an empty list without looking up clients', async () => {
    const reads = mockReads({ mcp_oauth_refresh_tokens: { data: [], error: null } });
    await expect((await list()).json()).resolves.toEqual({ success: true, apps: [] });
    expect(reads).toHaveLength(1);
  });

  it.each(['mcp_oauth_refresh_tokens', 'mcp_oauth_clients'])('answers 500 when %s cannot be read', async (table) => {
    mockReads({
      mcp_oauth_refresh_tokens: { data: [{ client_id: 'c', created_at: '2026-12-20T00:00:00Z' }], error: null },
      mcp_oauth_clients: { data: [], error: null },
      [table]: { data: null, error: { message: 'down' } },
    });
    expect((await list()).status).toBe(500);
  });
});

describe('POST /api/connected-apps/disconnect', () => {
  it('disconnects the app for the signed-in user only', async () => {
    h.rpc.mockResolvedValue({ data: true, error: null });
    const response = await disconnect(JSON.stringify({ clientId: 'mcp_client_1' }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true, disconnected: true });
    expect(h.rpc).toHaveBeenCalledWith('disconnect_mcp_client', { p_user_id: 'user-1', p_client_id: 'mcp_client_1' });
  });

  it.each(['', '{}', '{"clientId":""}', '{"clientId":"a","userId":"user-2"}'])('rejects the body %s', async (body) => {
    expect((await disconnect(body)).status).toBe(400);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it('answers 500 when the store fails', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    expect((await disconnect(JSON.stringify({ clientId: 'mcp_client_1' }))).status).toBe(500);
  });
});

it('needs a browser session on both routes', async () => {
  h.session.mockImplementation(async () => ({ auth: null, error: NextResponse.json({}, { status: 401 }) }));
  expect((await list()).status).toBe(401);
  expect((await disconnect(JSON.stringify({ clientId: 'c' }))).status).toBe(401);
  expect(h.rpc).not.toHaveBeenCalled();
});
