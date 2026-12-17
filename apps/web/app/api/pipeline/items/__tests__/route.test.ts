import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: vi.fn(async () => null),
}));
vi.mock('@/lib/pipeline-items-list', () => ({
  listGateItemsForOwner: vi.fn(),
  listItemsForOwner: vi.fn(),
}));
vi.mock('@/lib/persona-pipeline-store', () => ({
  enqueueItem: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(() => ({})),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock('@/lib/api-error-reporting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api-error-reporting')>();
  return {
    ...actual,
    withApiErrorReporting: vi.fn((_label: string, handler: unknown, _options?: unknown) => handler),
  };
});

import { GET, POST } from '../route';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { requireSupabaseSession } from '@/lib/request-auth';
import { applyRateLimit } from '@/lib/rate-limit';
import { listGateItemsForOwner, listItemsForOwner } from '@/lib/pipeline-items-list';
import { enqueueItem } from '@/lib/persona-pipeline-store';

const wrapperCallsAtImport = [...vi.mocked(withApiErrorReporting).mock.calls];

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PERSONA_ID = '22222222-2222-4222-8222-222222222222';
const CALLER = { userId: USER_ID, personaIds: null, machine: false };
const SENTINEL = NextResponse.json({ sentinel: true });

function session() {
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: USER_ID, personaIds: null }, error: null } as never);
}

function getRequest(query: string): Request {
  return new Request(`http://localhost/api/pipeline/items${query}`);
}

function postRequest(body: unknown): Request {
  return new Request('http://localhost/api/pipeline/items', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function bodyOf(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(applyRateLimit).mockResolvedValue(null);
  vi.mocked(listGateItemsForOwner).mockResolvedValue(SENTINEL);
  vi.mocked(listItemsForOwner).mockResolvedValue(SENTINEL);
  vi.mocked(enqueueItem).mockResolvedValue(SENTINEL);
  session();
});

describe('error-reporting wrapper options', () => {
  it('silences success reporting for the GET polling route (#1062)', () => {
    const getCall = wrapperCallsAtImport.find(([label]) => label === 'GET /api/pipeline/items');
    expect(getCall?.[2]).toEqual({ getUserId: resolveReportingUserId, reportSuccess: false });
  });

  it('does not silence success reporting for POST', () => {
    const postCall = wrapperCallsAtImport.find(([label]) => label === 'POST /api/pipeline/items');
    expect(postCall?.[2]).toEqual({ getUserId: resolveReportingUserId });
    expect((postCall?.[2] as { reportSuccess?: unknown } | undefined)?.reportSuccess).toBeUndefined();
  });
});

describe('GET /api/pipeline/items', () => {
  it('answers 401 without a session', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: null, error: null } as never);
    const response = await GET(getRequest('?gate=1'));
    expect(response.status).toBe(401);
  });

  it('passes the auth error through', async () => {
    const unauthorized = NextResponse.json({ error: 'nope' }, { status: 401 });
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: null, error: unauthorized } as never);
    expect(await GET(getRequest('?gate=1'))).toBe(unauthorized);
  });

  it('stops at the rate limit', async () => {
    const limited = NextResponse.json({ error: 'slow down' }, { status: 429 });
    vi.mocked(applyRateLimit).mockResolvedValue(limited);
    expect(await GET(getRequest('?gate=1'))).toBe(limited);
  });

  it.each([
    ['a gate value other than 1', '?gate=2', 'gate'],
    ['a limit below 1', '?gate=1&limit=0', 'limit'],
    ['a limit above 100', '?gate=1&limit=101', 'limit'],
    ['a limit that is not a number', '?gate=1&limit=abc', 'limit'],
    ['a query field it does not know', '?gate=1&foo=1', 'foo'],
    ['a missing persona id', '', 'personaId'],
    ['a persona id that is not a uuid', '?personaId=not-a-uuid', 'personaId'],
    ['an unknown item status', `?personaId=${PERSONA_ID}&status=whatever`, 'status'],
    ['a node id that is not a pipe id', `?personaId=${PERSONA_ID}&nodeId=Not An Id`, 'nodeId'],
  ])('rejects %s', async (_name, query, field) => {
    const response = await GET(getRequest(query as string));
    expect(response.status).toBe(400);
    expect((await bodyOf(response)).field).toBe(field);
  });

  it('lists the gate items with the default limit', async () => {
    const response = await GET(getRequest('?gate=1'));
    expect(response).toBe(SENTINEL);
    expect(listGateItemsForOwner).toHaveBeenCalledWith(USER_ID, 50, 'GET /api/pipeline/items');
    expect(listItemsForOwner).not.toHaveBeenCalled();
  });

  it('lists the gate items with the asked limit', async () => {
    await GET(getRequest('?gate=1&limit=100'));
    expect(listGateItemsForOwner).toHaveBeenCalledWith(USER_ID, 100, 'GET /api/pipeline/items');
  });

  it('lists the items of a persona with the filters it received', async () => {
    const response = await GET(getRequest(`?personaId=${PERSONA_ID}&status=ready&nodeId=approve-cut&limit=5`));
    expect(response).toBe(SENTINEL);
    expect(listItemsForOwner).toHaveBeenCalledWith(
      USER_ID,
      { personaId: PERSONA_ID, status: 'ready', nodeId: 'approve-cut', limit: 5 },
      'GET /api/pipeline/items',
    );
  });
});

describe('POST /api/pipeline/items', () => {
  it('answers 401 without a session', async () => {
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: null, error: null } as never);
    const response = await POST(postRequest({ personaId: PERSONA_ID, text: 'hello' }));
    expect(response.status).toBe(401);
  });

  it('stops at the rate limit', async () => {
    const limited = NextResponse.json({ error: 'slow down' }, { status: 429 });
    vi.mocked(applyRateLimit).mockResolvedValue(limited);
    expect(await POST(postRequest({ personaId: PERSONA_ID, text: 'hello' }))).toBe(limited);
  });

  it.each([
    ['a body that is not json', '{', 'body'],
    ['a body field it does not know', { personaId: PERSONA_ID, text: 'hello', extra: 1 }, 'extra'],
    ['a missing persona id', { text: 'hello' }, 'personaId'],
    ['a pipeline slug that is not a slug', { personaId: PERSONA_ID, pipeline: 'no spaces allowed', text: 'hello' }, 'pipeline'],
    ['item and text in the same body', { personaId: PERSONA_ID, item: { text: 'a' }, text: 'b' }, 'text'],
    ['an item without text, link or media', { personaId: PERSONA_ID, item: {} }, 'item'],
  ])('rejects %s', async (_name, body, field) => {
    const response = await POST(postRequest(body));
    expect(response.status).toBe(400);
    expect((await bodyOf(response)).field).toBe(field);
  });

  it('enqueues the body without a payload', async () => {
    const response = await POST(postRequest({ personaId: PERSONA_ID }));
    expect(response).toBe(SENTINEL);
    expect(enqueueItem).toHaveBeenCalledWith(CALLER, PERSONA_ID, null, null, 'POST /api/pipeline/items');
  });

  it('enqueues the text alias as the payload', async () => {
    await POST(postRequest({ personaId: PERSONA_ID, text: 'hello' }));
    expect(enqueueItem).toHaveBeenCalledWith(CALLER, PERSONA_ID, null, { text: 'hello' }, 'POST /api/pipeline/items');
  });

  it('enqueues the item into the pipeline it names', async () => {
    await POST(postRequest({ personaId: PERSONA_ID, pipeline: 'launch', item: { text: 'hello', links: ['https://x.invalid'] } }));
    expect(enqueueItem).toHaveBeenCalledWith(
      CALLER,
      PERSONA_ID,
      'launch',
      { text: 'hello', links: ['https://x.invalid'] },
      'POST /api/pipeline/items',
    );
  });
});
