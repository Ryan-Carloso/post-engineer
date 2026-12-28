import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextResponse } from 'next/server';

const update = vi.hoisted(() => ({ values: vi.fn(), filters: vi.fn(), answer: { data: [] as unknown[] | null, error: null as { message: string } | null } }));

vi.mock('@/lib/request-auth', () => ({ requireWebSession: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(() => 'log-id'), warn: vi.fn(() => 'log-id'), info: vi.fn(() => 'log-id') } }));
vi.mock('@/lib/comment-notices/store', () => ({ listCommentNotices: vi.fn(), refreshCommentNotices: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({
    from: () => {
      const chain = {
        update: (values: unknown) => { update.values(values); return chain; },
        eq: (column: string, value: unknown) => { update.filters(column, value); return chain; },
        select: async () => update.answer,
      };
      return chain;
    },
  }),
}));
vi.mock('@/lib/rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/rate-limit')>();
  return { ...actual, applyRateLimit: vi.fn().mockResolvedValue(null) };
});

import { requireWebSession } from '@/lib/request-auth';
import { listCommentNotices, refreshCommentNotices } from '@/lib/comment-notices/store';
import { GET } from '../route';
import { POST } from '../seen/route';

const NOTICE_ID = '872827cb-6345-45b8-8153-60924092a648';

function seen(body: unknown): Promise<Response> {
  return POST(new Request('https://example.com/api/comment-notices/seen', { method: 'POST', body: JSON.stringify(body) }));
}

function list(): Promise<Response> {
  return GET(new Request('https://example.com/api/comment-notices'));
}

beforeEach(() => {
  vi.clearAllMocks();
  update.answer = { data: [{ id: NOTICE_ID }], error: null };
  vi.mocked(requireWebSession).mockResolvedValue({ auth: { userId: 'u1' }, error: null } as never);
});

describe('GET /api/comment-notices', () => {
  it('checks the networks first and then lists what is new', async () => {
    vi.mocked(listCommentNotices).mockImplementation(async () => {
      expect(refreshCommentNotices).toHaveBeenCalledTimes(1);
      return [];
    });
    const response = await list();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, notices: [] });
  });

  it('answers 500 when the list cannot be read', async () => {
    vi.mocked(listCommentNotices).mockRejectedValue(new Error('down'));
    expect((await list()).status).toBe(500);
  });

  it('refuses a request without a session', async () => {
    vi.mocked(requireWebSession).mockResolvedValue({ auth: null, error: NextResponse.json({}, { status: 401 }) } as never);
    expect((await list()).status).toBe(401);
    expect(refreshCommentNotices).not.toHaveBeenCalled();
  });
});

describe('POST /api/comment-notices/seen', () => {
  it('clears only the notice of the signed-in user', async () => {
    expect((await seen({ noticeId: NOTICE_ID })).status).toBe(200);
    expect(update.values).toHaveBeenCalledWith({ seen_at: expect.any(String), new_count: 0 });
    expect(update.filters.mock.calls).toEqual([['id', NOTICE_ID], ['user_id', 'u1']]);
  });

  it('answers 404 when the notice is not theirs', async () => {
    update.answer = { data: [], error: null };
    expect((await seen({ noticeId: NOTICE_ID })).status).toBe(404);
  });

  it.each([null, {}, { noticeId: 'x' }, { noticeId: NOTICE_ID, extra: 1 }])('rejects the body %j', async (body) => {
    expect((await seen(body)).status).toBe(400);
    expect(update.values).not.toHaveBeenCalled();
  });

  it('answers 500 when the write fails', async () => {
    update.answer = { data: null, error: { message: 'down' } };
    expect((await seen({ noticeId: NOTICE_ID })).status).toBe(500);
  });
});
