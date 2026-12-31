import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('@/lib/rate-limit', () => ({ applyRateLimit: vi.fn(async () => null), RATE_LIMITS: { pinterestBoards: {}, pinterestBoardCreate: {} } }));
vi.mock('@/lib/api-error-reporting', () => ({
  withApiErrorReporting: (_route: string, handler: unknown) => handler,
  resolveReportingUserId: vi.fn(),
  markApiErrorReported: vi.fn(),
  attachApiErrorProperties: vi.fn(),
}));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn(() => ({ __mock: 'service' })) }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/pinterest-tokens', () => ({
  getValidPinterestAccessToken: vi.fn(async () => 'at-1'),
  getValidPinterestAccessTokenForBoards: vi.fn(async () => 'at-1'),
}));
vi.mock('@/lib/pinterest', () => ({ fetchPinterestBoards: vi.fn(), createPinterestBoard: vi.fn() }));

vi.mock('@/lib/pinterest-default-board', () => ({ savePinterestDefaultBoard: vi.fn() }));

import { GET, POST, PUT } from '@/app/api/pinterest/boards/route';
import { requireSupabaseSession } from '@/lib/request-auth';
import { savePinterestDefaultBoard } from '@/lib/pinterest-default-board';
import { getValidPinterestAccessToken, getValidPinterestAccessTokenForBoards } from '@/lib/pinterest-tokens';
import { createPinterestBoard, fetchPinterestBoards } from '@/lib/pinterest';
import { AccountNotFoundError, PinterestError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { ListPinterestBoardsResponseSchema, SetPinterestDefaultBoardResponseSchema } from '@/lib/contracts/accounts';

const BOARDS = 'https://app.example/api/pinterest/boards';

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getValidPinterestAccessTokenForBoards).mockResolvedValue('at-1');
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: { userId: 'user-1' }, error: null } as never);
  vi.mocked(createPinterestBoard).mockResolvedValue({ id: 'b9', name: 'Nova Pasta', description: null });
  vi.mocked(fetchPinterestBoards).mockResolvedValue([
    { id: 'b1', name: 'Board One', description: null },
    { id: 'b2', name: 'Board Two', description: 'd' },
  ]);
});

describe('GET /api/pinterest/boards', () => {
  it('lists the boards of the account with a refreshed token', async () => {
    const res = await GET(new NextRequest(`${BOARDS}?accountId=user-9`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; boards: unknown[] };
    expect(ListPinterestBoardsResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      success: true,
      boards: [
        { id: 'b1', name: 'Board One', description: null },
        { id: 'b2', name: 'Board Two', description: 'd' },
      ],
    });
    expect(getValidPinterestAccessTokenForBoards).toHaveBeenCalledWith(expect.anything(), 'user-1', 'user-9');
    expect(fetchPinterestBoards).toHaveBeenCalledWith('at-1');
  });

  it('lists boards when the accountId is a social account record id', async () => {
    const res = await GET(new NextRequest(`${BOARDS}?accountId=640faaf8-ea2c-4799-a8a7-34d4745a4a44`));
    expect(res.status).toBe(200);
    expect(getValidPinterestAccessTokenForBoards).toHaveBeenCalledWith(
      expect.anything(),
      'user-1',
      '640faaf8-ea2c-4799-a8a7-34d4745a4a44',
    );
    expect(fetchPinterestBoards).toHaveBeenCalledWith('at-1');
  });

  it('returns 404 with ACCOUNT_NOT_FOUND when the account does not exist', async () => {
    vi.mocked(getValidPinterestAccessTokenForBoards).mockRejectedValue(
      new AccountNotFoundError('Social account not found for pinterest/nope'),
    );
    const res = await GET(new NextRequest(`${BOARDS}?accountId=nope`));
    expect(res.status).toBe(404);
    const body = (await res.json()) as { success: boolean; code: string };
    expect(body.success).toBe(false);
    expect(body.code).toBe('ACCOUNT_NOT_FOUND');
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('[GET /api/pinterest/boards] 404 Pinterest account not found.', {
      account_id: 'nope',
      code: 'ACCOUNT_NOT_FOUND',
      route: 'GET /api/pinterest/boards',
    });
    expect(fetchPinterestBoards).not.toHaveBeenCalled();
  });

  it('returns 400 without an accountId', async () => {
    const res = await GET(new NextRequest(BOARDS));
    expect(res.status).toBe(400);
    expect(fetchPinterestBoards).not.toHaveBeenCalled();
  });

  it('returns the session error when unauthenticated', async () => {
    const authError = NextResponse.json({ success: false, error: 'Authentication required.' }, { status: 401 });
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: null, error: authError } as never);
    const res = await GET(new NextRequest(`${BOARDS}?accountId=user-9`));
    expect(res.status).toBe(401);
    expect(fetchPinterestBoards).not.toHaveBeenCalled();
  });

  it('returns 401 when Pinterest rejects the token', async () => {
    vi.mocked(fetchPinterestBoards).mockRejectedValue(new PinterestError('PINTEREST_BOARDS_FAILED: unauthorized', 401));
    const res = await GET(new NextRequest(`${BOARDS}?accountId=user-9`));
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Failed to list Pinterest boards.');
  });

  it('returns 502 when Pinterest fails for another reason', async () => {
    vi.mocked(fetchPinterestBoards).mockRejectedValue(new PinterestError('PINTEREST_BOARDS_FAILED: boom', 500));
    const res = await GET(new NextRequest(`${BOARDS}?accountId=user-9`));
    expect(res.status).toBe(502);
  });
});

describe('PUT /api/pinterest/boards', () => {
  const put = (body: unknown): ReturnType<typeof PUT> => PUT(new NextRequest(BOARDS, { method: 'PUT', body: JSON.stringify(body) }));

  it('saves a board of the account as its default', async () => {
    const res = await put({ accountId: ' user-9 ', boardId: 'b2' });
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    expect(SetPinterestDefaultBoardResponseSchema.parse(body)).toEqual({ success: true, board: { id: 'b2', name: 'Board Two' } });
    expect(savePinterestDefaultBoard).toHaveBeenCalledWith('user-1', 'user-9', { id: 'b2', name: 'Board Two' });
  });

  it('refuses a board of another account', async () => {
    const res = await put({ accountId: 'user-9', boardId: 'elsewhere' });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ field: 'boardId' });
    expect(savePinterestDefaultBoard).not.toHaveBeenCalled();
  });

  it.each([[{ boardId: 'b1' }, 'accountId'], [{ accountId: 'user-9', boardId: ' ' }, 'boardId']])('rejects %j', async (body, field) => {
    const res = await put(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ field });
    expect(fetchPinterestBoards).not.toHaveBeenCalled();
  });

  it('answers 404 for an account of someone else', async () => {
    vi.mocked(savePinterestDefaultBoard).mockRejectedValueOnce(new AccountNotFoundError('nope'));
    const res = await put({ accountId: 'user-9', boardId: 'b1' });
    expect(res.status).toBe(404);
  });

  it('requires a session', async () => {
    const authError = NextResponse.json({ success: false }, { status: 401 });
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: null, error: authError } as never);
    expect((await put({ accountId: 'user-9', boardId: 'b1' })).status).toBe(401);
  });
});

describe('POST /api/pinterest/boards', () => {
  const post = (body: unknown): ReturnType<typeof POST> => POST(new NextRequest(BOARDS, { method: 'POST', body: JSON.stringify(body) }));

  it('creates the board and saves it as the account default', async () => {
    const res = await post({ accountId: ' user-9 ', name: ' Nova Pasta ' });
    expect(res.status).toBe(201);
    const body: unknown = await res.json();
    expect(SetPinterestDefaultBoardResponseSchema.parse(body)).toEqual({ success: true, board: { id: 'b9', name: 'Nova Pasta' } });
    expect(createPinterestBoard).toHaveBeenCalledWith('at-1', 'Nova Pasta');
    expect(savePinterestDefaultBoard).toHaveBeenCalledWith('user-1', 'user-9', { id: 'b9', name: 'Nova Pasta' });
  });

  it.each([[{ name: 'Nova' }, 'accountId'], [{ accountId: 'user-9', name: ' ' }, 'name'], [{ accountId: 'user-9', name: 'x'.repeat(101) }, 'name']])('rejects %j', async (body, field) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ field });
    expect(createPinterestBoard).not.toHaveBeenCalled();
  });

  it('answers 404 for an account of someone else', async () => {
    vi.mocked(getValidPinterestAccessToken).mockRejectedValueOnce(new AccountNotFoundError('nope'));
    const res = await post({ accountId: 'user-9', name: 'Nova' });
    expect(res.status).toBe(404);
    expect(createPinterestBoard).not.toHaveBeenCalled();
  });

  it('surfaces a Pinterest refusal as 502, never a dead end', async () => {
    vi.mocked(createPinterestBoard).mockRejectedValueOnce(new PinterestError('PINTEREST_BOARD_CREATE_FAILED: not allowed', 403));
    const res = await post({ accountId: 'user-9', name: 'Nova' });
    expect(res.status).toBe(502);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Failed to create the Pinterest board.');
    expect(savePinterestDefaultBoard).not.toHaveBeenCalled();
  });

  it('requires a session', async () => {
    const authError = NextResponse.json({ success: false }, { status: 401 });
    vi.mocked(requireSupabaseSession).mockResolvedValue({ auth: null, error: authError } as never);
    expect((await post({ accountId: 'user-9', name: 'Nova' })).status).toBe(401);
    expect(createPinterestBoard).not.toHaveBeenCalled();
  });
});
