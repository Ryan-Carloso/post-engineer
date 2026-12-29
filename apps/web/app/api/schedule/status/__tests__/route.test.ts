import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());
import { NextResponse } from 'next/server';

vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: vi.fn(async () => null),
}));
vi.mock('@/lib/request-auth', () => ({
  requireSupabaseSession: vi.fn(),
}));
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(() => 'test-log-id'), warn: vi.fn(() => 'test-log-id'), info: vi.fn() },
}));

import { GET } from '../route';
import { parseStatusLimit as parseLimit, parseStatusPersonaId } from '@/lib/contracts/schedule';
import { ListPostsInRangeResponseSchema, ListPostsResponseSchema, RANGE_STATUSES } from '@/lib/contracts/schedule';
import { SCHEDULE_ACCOUNT_COLUMNS } from '@/lib/contracts/providers';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { logger } from '@/lib/logger';
import { postsTableFake, SERVER_ROW_CAP } from '@/test/posts-table-fake';

describe('parseStatusLimit', () => {
  it('defaults to 10 when the param is missing', () => {
    expect(parseLimit(null)).toBe(10);
  });

  it('accepts valid positive integers', () => {
    expect(parseLimit('50')).toBe(50);
    expect(parseLimit('1')).toBe(1);
  });

  it('falls back to 10 for non-numeric or non-positive values', () => {
    expect(parseLimit('abc')).toBe(10);
    expect(parseLimit('0')).toBe(10);
    expect(parseLimit('-5')).toBe(10);
    expect(parseLimit('')).toBe(10);
  });

  it('falls back to 10 for partially-numeric values', () => {
    expect(parseLimit('12abc')).toBe(10);
    expect(parseLimit(' 20')).toBe(10);
    expect(parseLimit('20 ')).toBe(10);
  });

  it('caps the limit at 500', () => {
    expect(parseLimit('1000')).toBe(500);
    expect(parseLimit('500')).toBe(500);
  });
});

describe('parseStatusPersonaId', () => {
  it('classifies a name-like rejected value by kind and length without returning the raw value', () => {
    const result = parseStatusPersonaId(new URLSearchParams('personaId=ana'));
    expect(result).toEqual({
      kind: 'error',
      message: 'personaId must be a UUID.',
      valueKind: 'name-like',
      length: 3,
    });
    expect(JSON.stringify(result)).not.toContain('"ana"');
  });

  it('classifies an empty rejected value', () => {
    expect(parseStatusPersonaId(new URLSearchParams('personaId='))).toEqual({
      kind: 'error',
      message: 'personaId must be a UUID.',
      valueKind: 'empty',
      length: 0,
    });
  });

  it('classifies a dash-shaped non-UUID as uuid-like', () => {
    const truncated = '11111111-2222-4333-8444-55555555555';
    expect(parseStatusPersonaId(new URLSearchParams(`personaId=${truncated}`))).toEqual({
      kind: 'error',
      message: 'personaId must be a UUID.',
      valueKind: 'uuid-like',
      length: 35,
    });
  });

  it('returns a valid UUID as persona with no classification attached', () => {
    const result = parseStatusPersonaId(
      new URLSearchParams('personaId=AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE'),
    );
    expect(result).toEqual({ kind: 'persona', personaId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee' });
    expect(result).not.toHaveProperty('valueKind');
    expect(result).not.toHaveProperty('length');
  });

  it('returns none when the param is absent', () => {
    expect(parseStatusPersonaId(new URLSearchParams())).toEqual({ kind: 'none' });
  });
});

const USER_ID = 'user-1';

function mockPostsClient(upcoming: unknown[], recent: unknown[], queue: unknown[] = [], any?: unknown[], publishing: unknown[] = [], publishingAny: unknown[] = publishing.length > 0 ? [{ id: 'any-pub' }] : []) {
  let limitCalls = 0;
  const chain = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    contains: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn(async () => {
      const call = limitCalls++;
      const anyRows = any ?? (upcoming.length > 0 || recent.length > 0 ? [{ id: 'any-1' }] : []);
      const byCall = [upcoming, recent, publishing, anyRows, publishingAny];
      return { data: byCall[call] ?? [], error: null };
    }),
    then: (resolve: (value: unknown) => void) =>
      resolve({ data: queue, error: null }),
  };
  const from = vi.fn(() => chain);
  return { from, chain };
}

function mockAuthSession(auth: unknown, error: unknown) {
  vi.mocked(requireSupabaseSession).mockResolvedValue({ auth, error } as never);
}

function mockViewPostsClient(schedules: Array<{ id: string; persona_id: string | null }>, posts: Record<string, unknown>[]) {
  return postsTableFake({
    schedules: schedules.map((schedule) => ({
      ...schedule,
      user_id: USER_ID,
      providers: [],
      ...Object.fromEntries(Object.values(SCHEDULE_ACCOUNT_COLUMNS).map((column) => [column, []])),
    })),
    posts: posts.map((post) => ({ ...post, user_id: USER_ID })),
  });
}

describe('GET auth', () => {
  const upcoming = [{ id: 'up-1', slot_at: '2026-09-24T10:00:00Z', status: 'ready', title: 'Next', schedule_id: 's1', error: null, published_at: null}];
  const recent = [{ id: 're-1', slot_at: '2026-09-20T10:00:00Z', status: 'published', title: 'Old', schedule_id: 's1', error: null, published_at: null}];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://example.com');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('accepts an API key and queries with the service client', async () => {
    const client = mockPostsClient(upcoming, recent);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request('https://example.com/api/schedule/status?limit=5'));

    expect(requireSupabaseSession).toHaveBeenCalledOnce();
    expect(createSupabaseServiceClient).toHaveBeenCalledOnce();
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
    expect(client.chain.eq).toHaveBeenCalledWith('user_id', USER_ID);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(ListPostsResponseSchema.safeParse(body).success).toBe(true);
    const upcomingSelect = client.chain.select.mock.calls[0]?.[0] as string;
    expect(upcomingSelect).toContain('error');
    expect(upcomingSelect).toContain('published_at');
    expect(body).toEqual({
      success: true,
      upcoming: upcoming.map((slot) => ({
        ...slot,
        media: null,
        postUrl: `https://example.com/posts/${slot.id}`,
      })),
      recent: recent.map((slot) => ({
        ...slot,
        media: null,
        postUrl: `https://example.com/posts/${slot.id}`,
      })),
      hasAnyPost: true,
    });
  });

  it('builds postUrl from the public app URL, not the proxy request origin', async () => {
    const client = mockPostsClient(upcoming, recent);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://post-engineer.com');

    const response = await GET(new Request('http://0.0.0.0:3000/api/schedule/status?limit=5'));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.upcoming[0].postUrl).toBe('https://post-engineer.com/posts/up-1');
    expect(body.recent[0].postUrl).toBe('https://post-engineer.com/posts/re-1');
  });

  it('keeps working with a cookie session through the server client', async () => {
    const client = mockPostsClient(upcoming, recent);
    mockAuthSession({ userId: USER_ID, accessToken: 'jwt' }, null);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);

    const response = await GET(new Request('https://example.com/api/schedule/status'));

    expect(createSupabaseServerClient).toHaveBeenCalledOnce();
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
    expect(client.chain.eq).toHaveBeenCalledWith('user_id', USER_ID);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      success: true,
      upcoming: upcoming.map((slot) => ({
        ...slot,
        media: null,
        postUrl: `https://example.com/posts/${slot.id}`,
      })),
      recent: recent.map((slot) => ({
        ...slot,
        media: null,
        postUrl: `https://example.com/posts/${slot.id}`,
      })),
      hasAnyPost: true,
    });
  });

  it('returns 401 when authentication fails', async () => {
    const authError = NextResponse.json(
      { success: false, error: 'Authentication required.' },
      { status: 401 },
    );
    mockAuthSession(null, authError);

    const response = await GET(new Request('https://example.com/api/schedule/status'));

    expect(response.status).toBe(401);
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });

  it('uses the service client for OAuth tokens (no silent-empty via RLS)', async () => {
    const client = mockPostsClient(upcoming, recent);
    mockAuthSession({ userId: USER_ID, accessToken: 'oauth.jwt.token', isOAuth: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request('https://example.com/api/schedule/status'));

    expect(createSupabaseServiceClient).toHaveBeenCalledOnce();
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      success: true,
      upcoming: upcoming.map((slot) => ({
        ...slot,
        media: null,
        postUrl: `https://example.com/posts/${slot.id}`,
      })),
      recent: recent.map((slot) => ({
        ...slot,
        media: null,
        postUrl: `https://example.com/posts/${slot.id}`,
      })),
      hasAnyPost: true,
    });
  });

  it('shows an API key schedules of every persona of its owner with no schedule lookup', async () => {
    const allowedUpcoming = [{ id: 'up-1', slot_at: '2026-09-24T10:00:00Z', status: 'ready', title: 'Next', schedule_id: 's1', error: null, published_at: null}];
    const allowedRecent = [{ id: 're-1', slot_at: '2026-09-20T10:00:00Z', status: 'published', title: 'Old', schedule_id: 's1', error: null, published_at: null}];
    const client = mockViewPostsClient(
      [{ id: 's1', persona_id: 'p1' }],
      [...allowedUpcoming, ...allowedRecent],
    );
    mockAuthSession(
      { userId: USER_ID, accessToken: 'pe_live_key', isApiKey: true, keyId: 'key-1' },
      null,
    );
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request('https://example.com/api/schedule/status'));

    expect(response.status).toBe(200);
    expect(client.from).not.toHaveBeenCalledWith('schedules');
    const body = await response.json();
    expect(body).toEqual({
      success: true,
      upcoming: allowedUpcoming.map((slot) => ({
        ...slot,
        media: null,
        postUrl: `https://example.com/posts/${slot.id}`,
      })),
      recent: allowedRecent.map((slot) => ({
        ...slot,
        media: null,
        postUrl: `https://example.com/posts/${slot.id}`,
      })),
      hasAnyPost: true,
    });
  });

  it('keeps a persona-less schedule visible to an API key', async () => {
    const upcoming = [{ id: 'up-9', slot_at: '2026-09-24T10:00:00Z', status: 'ready', title: 'No persona', schedule_id: 's9', error: null, published_at: null}];
    const client = mockViewPostsClient(
      [{ id: 's9', persona_id: null }],
      upcoming,
    );
    mockAuthSession(
      { userId: USER_ID, accessToken: 'pe_live_key', isApiKey: true, keyId: 'key-1' },
      null,
    );
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request('https://example.com/api/schedule/status'));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.upcoming).toHaveLength(1);
    expect(body.upcoming[0].title).toBe('No persona');
  });


  it('orders posts sharing a slot_at by id in upcoming and recent', async () => {
    const slot = { slot_at: '2026-09-24T10:00:00Z', title: 'Tie', schedule_id: 's1', error: null, published_at: null };
    const client = mockViewPostsClient(
      [{ id: 's1', persona_id: null }],
      [
        { ...slot, id: 'b', status: 'ready' },
        { ...slot, id: 'a', status: 'ready' },
        { ...slot, id: 'd', status: 'published' },
        { ...slot, id: 'c', status: 'published' },
      ],
    );
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_live_key', isApiKey: true, keyId: 'key-1' }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const response = await GET(new Request('https://example.com/api/schedule/status'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.upcoming.map((row: { id: string }) => row.id)).toEqual(['a', 'b']);
    expect(body.recent.map((row: { id: string }) => row.id)).toEqual(['c', 'd']);
  });

  it('returns empty lists for an API key when the owner has no posts', async () => {
    const client = mockPostsClient([], []);
    mockAuthSession(
      { userId: USER_ID, accessToken: 'pe_live_key', isApiKey: true, keyId: 'key-1' },
      null,
    );
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const response = await GET(new Request('https://example.com/api/schedule/status'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, upcoming: [], recent: [], hasAnyPost: false });
  });
});

describe('hasAnyPost', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('is true when the only posts are stale past pending slots invisible to upcoming/recent', async () => {
    const client = mockPostsClient([], [], [], [{ id: 'stale-1' }]);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request('https://example.com/api/schedule/status?limit=1'));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ success: true, upcoming: [], recent: [], hasAnyPost: true });
  });

  it('is false when the account has no posts at all', async () => {
    const client = mockPostsClient([], []);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request('https://example.com/api/schedule/status?limit=1'));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ success: true, upcoming: [], recent: [], hasAnyPost: false });
  });
});




describe('GET query contracts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function getWithLimit(limitParam: string | null) {
    const upcoming = [
      { id: 'up-1', slot_at: '2026-09-24T10:00:00Z', status: 'ready', title: 'Next', schedule_id: 's1', error: null, published_at: null},
    ];
    const client = mockPostsClient(upcoming, []);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const url =
      limitParam === null
        ? 'https://example.com/api/schedule/status'
        : `https://example.com/api/schedule/status?limit=${limitParam}`;
    const response = await GET(new Request(url));
    expect(response.status).toBe(200);
    return client;
  }

  it('queries scheduled_posts five times, each filtered by the caller user id', async () => {
    const client = await getWithLimit(null);
    const fromCalls: unknown[][] = client.from.mock.calls;
    expect(fromCalls).toHaveLength(5);
    expect(fromCalls.every(([table]) => table === 'scheduled_posts')).toBe(true);
    const eqCalls: unknown[][] = client.chain.eq.mock.calls;
    expect(eqCalls).toHaveLength(5);
    expect(eqCalls.every(([column, value]) => column === 'user_id' && value === USER_ID)).toBe(true);
  });

  it('filters upcoming, recent, publishing and existence queries by status', async () => {
    const client = await getWithLimit(null);
    const inCalls = client.chain.in.mock.calls;
    expect(inCalls).toContainEqual(['status', ['ready']]);
    expect(inCalls).toContainEqual(['status', ['published', 'failed', 'expired']]);
    expect(inCalls).toContainEqual(['status', ['publishing']]);
    expect(inCalls.filter(([column]: unknown[]) => column === 'status')).toHaveLength(4);
  });

  it('selects the documented columns on every query', async () => {
    const client = await getWithLimit(null);
    expect(client.chain.select).toHaveBeenCalledWith(
      'id, slot_at, status, title, error, published_at, schedule_id, media_kind, media_ref, media_content_type, media_expires_at',
    );
    expect(client.chain.select).toHaveBeenCalledWith(
      'id, slot_at, status, title, error, published_at, schedule_id, publish_outcomes, publish_not_before, media_kind, media_ref, media_content_type, media_expires_at',
    );
    expect(client.chain.select).toHaveBeenCalledWith('id');
  });

  it('orders upcoming ascending and recent descending by slot_at', async () => {
    const client = await getWithLimit(null);
    const orderCalls: unknown[][] = client.chain.order.mock.calls;
    const ascending = orderCalls.filter(
      ([column, options]) =>
        column === 'slot_at' && (options as { ascending?: boolean } | null)?.ascending === true,
    );
    const descending = orderCalls.filter(
      ([column, options]) =>
        column === 'slot_at' && (options as { ascending?: boolean } | null)?.ascending === false,
    );
    expect(ascending).toHaveLength(2);
    expect(descending).toHaveLength(1);
    const idOrders = orderCalls.filter(([column]) => column === 'id');
    expect(idOrders).toHaveLength(3);
    expect(idOrders.every(([, options]) => (options as { ascending?: boolean } | null)?.ascending === true)).toBe(true);
  });

  it('keeps overdue ready slots in upcoming so polling does not stop before they publish', async () => {
    const client = await getWithLimit(null);
    expect(client.chain.gte).not.toHaveBeenCalledWith('slot_at', expect.any(String));
    expect(client.chain.in).toHaveBeenCalledWith('status', ['ready']);
  });

  it('applies the parsed limit to the paginated lists, and 1 to the existence row', async () => {
    const client = await getWithLimit('5');
    expect(client.chain.limit).toHaveBeenCalledTimes(5);
    expect(client.chain.limit).toHaveBeenNthCalledWith(1, 5);
    expect(client.chain.limit).toHaveBeenNthCalledWith(2, 5);
    expect(client.chain.limit).toHaveBeenNthCalledWith(3, 5);
    expect(client.chain.limit).toHaveBeenNthCalledWith(4, 1);
    expect(client.chain.limit).toHaveBeenNthCalledWith(5, 1);
  });

  it('does not filter by schedule id without a requested persona', async () => {
    const client = await getWithLimit(null);
    expect(client.from.mock.calls).toEqual(Array.from({ length: 5 }, () => ['scheduled_posts']));
    expect(client.chain.in).not.toHaveBeenCalledWith('schedule_id', expect.anything());
  });

  it('keeps the posts of another persona out of every list and flag of a persona filter', async () => {
    const otherPersonaPosts = ['ready', 'published', 'failed', 'expired', 'publishing'].map((status) => ({
      id: `other-${status}`, slot_at: '2026-09-24T10:00:00Z', status, title: status, schedule_id: 's2',
      publish_outcomes: [{ provider: 'bluesky', accountId: 'b1', status: 'failed', code: 'upload_limit', requiresUser: true }],
      error: null, published_at: null,
    }));
    const personaId = '11111111-2222-4333-8444-555555555555';
    const client = mockViewPostsClient([{ id: 's1', persona_id: personaId }, { id: 's2', persona_id: '22222222-3333-4444-8555-666666666666' }], otherPersonaPosts);
    mockAuthSession(
      { userId: USER_ID, accessToken: 'pe_live_key', isApiKey: true, keyId: 'key-1' },
      null,
    );
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const response = await GET(new Request(`https://example.com/api/schedule/status?personaId=${personaId}`));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, upcoming: [], recent: [], hasAnyPost: false });
  });

  it('puts a publishing slot with a user notice into upcoming', async () => {
    const notice = 'Bluesky did not publish because the email on this account is not verified. This is a problem with your account. Only you can fix it: verify the email on Bluesky.';
    let limitCalls = 0;
    const publishingRow = {
      id: 'pub-1',
      slot_at: '2026-09-24T10:00:00Z',
      status: 'publishing',
      title: 'Live',
      schedule_id: 's1',
      publish_outcomes: [{
        provider: 'bluesky',
        accountId: 'b1',
        status: 'failed',
        code: 'email_not_verified',
        requiresUser: true,
        notice,
      }],
      error: null, published_at: null};
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      contains: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn(async () => {
        const call = limitCalls++;
        return { data: call === 2 ? [publishingRow] : [], error: null };
      }),
      then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }),
    };
    const client = { from: vi.fn(() => chain) };
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request('https://example.com/api/schedule/status'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.upcoming).toHaveLength(1);
    expect(body.upcoming[0].id).toBe('pub-1');
    expect(body.upcoming[0].status).toBe('publishing');
    expect(body.upcoming[0].userNotices[0].notice).toBe(notice);
    expect(body.upcoming[0].userNotices[0].requiresUser).toBe(true);
    expect(body.upcoming[0].providerFailures[0].requiresUser).toBe(true);
    expect(body.upcoming[0].providerFailures[0].notice).toContain('Only you can fix');
    expect(body.upcoming[0].publish_outcomes).toBeUndefined();
    expect(body.recent).toEqual([]);
  });

  it('filters publishing slots by user notice or an upload limit in SQL, before the limit', async () => {
    const client = await getWithLimit(null);
    expect(client.chain.contains).not.toHaveBeenCalled();
    expect(client.chain.or).toHaveBeenCalledTimes(1);
    expect(client.chain.or).toHaveBeenCalledWith(
      'publish_outcomes.cs.[{"requiresUser":true}],publish_outcomes.cs.[{"code":"upload_limit"}],publish_outcomes.cs.[{"code":"rc_quota"}]',
    );
  });

  it('reports hasPublishing when an ordinary publishing slot is hidden from upcoming', async () => {
    const client = mockPostsClient([], [], [], undefined, [], [{ id: 'pub-any' }]);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const response = await GET(new Request('https://example.com/api/schedule/status'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.upcoming).toEqual([]);
    expect(body.hasPublishing).toBe(true);
  });

  it('puts a publishing slot waiting out an upload limit into upcoming', async () => {
    let limitCalls = 0;
    const publishingRow = {
      id: 'pub-limit-1',
      slot_at: '2026-09-24T10:00:00Z',
      status: 'publishing',
      title: 'Waiting',
      schedule_id: 's1',
      publish_outcomes: [{
        provider: 'youtube',
        accountId: 'yt-1',
        status: 'retrying',
        code: 'upload_limit',
        requiresUser: false,
        notice: null,
      }],
      error: null, published_at: null};
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      contains: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn(async () => {
        const call = limitCalls++;
        return { data: call === 2 ? [publishingRow] : [], error: null };
      }),
      then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }),
    };
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue({ from: vi.fn(() => chain) } as never);

    const response = await GET(new Request('https://example.com/api/schedule/status'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.upcoming).toHaveLength(1);
    expect(body.upcoming[0].id).toBe('pub-limit-1');
    expect(body.upcoming[0].status).toBe('publishing');
    expect(body.upcoming[0].providerFailures[0]).toMatchObject({
      code: 'upload_limit',
      status: 'retrying',
      requiresUser: false,
    });
    expect(body.upcoming[0].providerFailures[0].notice).toContain('upload or rate limit');
  });

  it('puts a publishing slot with an exhausted upload limit into upcoming', async () => {
    let limitCalls = 0;
    const publishingRow = {
      id: 'pub-limit-2',
      slot_at: '2026-09-24T10:00:00Z',
      status: 'publishing',
      title: 'Exhausted',
      schedule_id: 's1',
      publish_outcomes: [
        {
          provider: 'youtube',
          accountId: 'yt-1',
          status: 'failed',
          code: 'upload_limit',
          requiresUser: false,
          notice: null,
        },
        {
          provider: 'bluesky',
          accountId: 'b1',
          status: 'retrying',
          code: 'transient',
          requiresUser: false,
          notice: null,
        },
      ],
      error: null, published_at: null};
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      contains: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn(async () => {
        const call = limitCalls++;
        return { data: call === 2 ? [publishingRow] : [], error: null };
      }),
      then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }),
    };
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue({ from: vi.fn(() => chain) } as never);

    const response = await GET(new Request('https://example.com/api/schedule/status'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.upcoming).toHaveLength(1);
    expect(body.upcoming[0].id).toBe('pub-limit-2');
    expect(body.upcoming[0].providerFailures[0]).toMatchObject({
      code: 'upload_limit',
      status: 'failed',
      requiresUser: true,
    });
    expect(body.upcoming[0].providerFailures[0].notice).toContain('Automatic retries are finished');
  });

  it('merges publishing slots into upcoming by slot_at and caps the list at the limit', async () => {
    const outcome = { provider: 'bluesky', accountId: 'b1', status: 'failed', code: 'token_expired', requiresUser: true, notice: 'n' };
    const upcomingRows = [
      { id: 'up-1', slot_at: '2026-09-24T09:00:00Z', status: 'ready', title: 'A', schedule_id: 's1', error: null, published_at: null},
      { id: 'up-2', slot_at: '2026-09-24T11:00:00Z', status: 'ready', title: 'B', schedule_id: 's1', error: null, published_at: null},
    ];
    const publishingRows = [
      { id: 'pub-1', slot_at: '2026-09-24T10:00:00Z', status: 'publishing', title: 'P', schedule_id: 's1', publish_outcomes: [outcome], error: null, published_at: null},
    ];
    let limitCalls = 0;
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      contains: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn(async () => {
        const call = limitCalls++;
        return { data: call === 0 ? upcomingRows : call === 2 ? publishingRows : [], error: null };
      }),
      then: (resolve: (value: unknown) => void) => resolve({ data: [], error: null }),
    };
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue({ from: vi.fn(() => chain) } as never);

    const response = await GET(new Request('https://example.com/api/schedule/status?limit=2'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.upcoming.map((slot: { id: string }) => slot.id)).toEqual(['up-1', 'pub-1']);
  });

  it('serves ready descriptions and signed media previews in upcoming', async () => {
    const ready = [
      {
        id: 'aw-1',
        slot_at: '2026-09-25T10:00:00Z',
        status: 'ready',
        title: 'Held',
        description: 'Edited outside.',
        schedule_id: 's1',
        error: null,
        published_at: null,
        media_kind: 'image',
        media_ref: 'scheduled-media/user-1/pic.jpg',
        media_content_type: 'image/jpeg',
      },
    ];
    const client = mockPostsClient(ready, []);
    const mediaClient = {
      ...client,
      storage: {
        from: () => ({
          createSignedUrl: async () => ({
            data: { signedUrl: 'https://example.com/signed.jpg' },
            error: null,
          }),
        }),
      },
    };
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(mediaClient as never);

    const response = await GET(new Request('https://example.com/api/schedule/status'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(ListPostsResponseSchema.safeParse(body).success).toBe(true);
    expect(body.upcoming[0].description).toBe('Edited outside.');
    expect(body.upcoming[0].media).toEqual({
      kind: 'image',
      url: 'https://example.com/signed.jpg',
      contentType: 'image/jpeg',
      uploadId: null,
    });
    expect(body.upcoming[0].media_kind).toBeUndefined();
    expect(body.upcoming[0].media_ref).toBeUndefined();
    expect(body.upcoming[0].media_content_type).toBeUndefined();
  });

  it('resolves ready upload previews with one batched video_uploads query', async () => {
    const ready = [
      {
        id: 'aw-1',
        slot_at: '2026-09-25T10:00:00Z',
        status: 'ready',
        title: 'Held 1',
        schedule_id: 's1',
        error: null,
        published_at: null,
        media_kind: 'upload',
        media_ref: '11111111-1111-4111-8111-111111111111',
        media_content_type: 'video/mp4',
      },
      {
        id: 'aw-2',
        slot_at: '2026-09-26T10:00:00Z',
        status: 'ready',
        title: 'Held 2',
        schedule_id: 's1',
        error: null,
        published_at: null,
        media_kind: 'upload',
        media_ref: '22222222-2222-4222-8222-222222222222',
        media_content_type: 'video/mp4',
      },
      {
        id: 'aw-3',
        slot_at: '2026-09-27T10:00:00Z',
        status: 'ready',
        title: 'Held 3 (duplicate ref)',
        schedule_id: 's1',
        error: null,
        published_at: null,
        media_kind: 'upload',
        media_ref: '11111111-1111-4111-8111-111111111111',
        media_content_type: 'video/mp4',
      },
    ];
    const client = mockPostsClient(ready, []);
    const uploadsIn = vi.fn(async () => ({
      data: [
        { id: '11111111-1111-4111-8111-111111111111', storage_path: 'user-1/direct-uploads/upload-1.mp4', user_id: USER_ID, status: 'ready' },
        { id: '22222222-2222-4222-8222-222222222222', storage_path: 'user-1/direct-uploads/upload-2.mp4', user_id: USER_ID, status: 'ready' },
      ],
      error: null,
    }));
    const uploadsSelect = vi.fn(() => ({ in: uploadsIn }));
    const uploadsFrom = vi.fn(() => ({ select: uploadsSelect }));
    const from = vi.fn((table: string) => (table === 'video_uploads' ? uploadsFrom() : client.from()));
    const createSignedUrl = vi.fn(async () => ({
      data: { signedUrl: 'https://example.com/signed.mp4' },
      error: null,
    }));
    const storageFrom = vi.fn(() => ({ createSignedUrl }));
    const mediaClient = { ...client, from, storage: { from: storageFrom } };
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(mediaClient as never);

    const response = await GET(new Request('https://example.com/api/schedule/status'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(ListPostsResponseSchema.safeParse(body).success).toBe(true);
    expect(body.upcoming.map((slot: { id: string }) => slot.id)).toEqual(['aw-1', 'aw-2', 'aw-3']);
    expect(body.upcoming.map((slot: { media: { url: string | null } }) => slot.media.url)).toEqual([
      'https://example.com/signed.mp4',
      'https://example.com/signed.mp4',
      'https://example.com/signed.mp4',
    ]);
    expect(uploadsSelect).toHaveBeenCalledTimes(1);
    expect(uploadsSelect).toHaveBeenCalledWith('id, storage_path, user_id, status');
    expect(uploadsIn).toHaveBeenCalledTimes(1);
    expect(uploadsIn).toHaveBeenCalledWith('id', ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']);
    expect(createSignedUrl).toHaveBeenCalledTimes(2);
  });


  it('serves media with its uploadId on ready, publishing and recent rows, in one pass', async () => {
    const uploadRefBySlot = new Map([
      ['up-1', '11111111-1111-4111-8111-111111111111'],
      ['pub-1', '22222222-2222-4222-8222-222222222222'],
      ['re-1', '33333333-3333-4333-8333-333333333333'],
      ['re-2', '44444444-4444-4444-8444-444444444444'],
    ]);
    const uploadRow = (id: string, status: string) => ({
      id,
      slot_at: '2026-09-25T10:00:00Z',
      status,
      title: id,
      schedule_id: 's1',
      error: null,
      published_at: status === 'published' ? '2026-09-24T10:00:00Z' : null,
      media_kind: 'upload',
      media_ref: uploadRefBySlot.get(id),
      media_content_type: 'video/mp4',
      media_expires_at: '2999-01-01T00:00:00Z',
    });
    const client = mockPostsClient(
      [uploadRow('up-1', 'ready')],
      [uploadRow('re-1', 'published'), uploadRow('re-2', 'failed')],
      [],
      undefined,
      [uploadRow('pub-1', 'publishing')],
    );
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request('https://example.com/api/schedule/status'));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(ListPostsResponseSchema.safeParse(body).success).toBe(true);
    const byId = new Map([...body.upcoming, ...body.recent].map((slot: { id: string; media: { uploadId: string | null } | null }) => [slot.id, slot.media?.uploadId]));
    expect(byId.get('up-1')).toBe(uploadRefBySlot.get('up-1'));
    expect(byId.get('pub-1')).toBe(uploadRefBySlot.get('pub-1'));
    expect(byId.get('re-1')).toBe(uploadRefBySlot.get('re-1'));
    expect(byId.get('re-2')).toBe(uploadRefBySlot.get('re-2'));
    for (const slot of [...body.upcoming, ...body.recent]) {
      expect(slot.media_kind).toBeUndefined();
      expect(slot.media_ref).toBeUndefined();
      expect(slot.media_expires_at).toBeUndefined();
    }
    const selects = client.chain.select.mock.calls.map((call) => String(call[0]));
    expect(selects.filter((select) => select.includes('media_ref')).length).toBeGreaterThanOrEqual(3);
  });

  it('looks up upcoming and recent uploads together, and a failed lookup only nulls its own list', async () => {
    const upcomingRef = '11111111-1111-4111-8111-111111111111';
    const recentRef = '22222222-2222-4222-8222-222222222222';
    const uploadRow = (id: string, status: string, mediaRef: string) => ({
      id,
      slot_at: '2026-09-25T10:00:00Z',
      status,
      title: id,
      schedule_id: 's1',
      error: null,
      published_at: null,
      media_kind: 'upload',
      media_ref: mediaRef,
      media_content_type: 'video/mp4',
      media_expires_at: '2999-01-01T00:00:00Z',
    });
    const client = mockPostsClient(
      [uploadRow('up-1', 'ready', upcomingRef)],
      [uploadRow('re-1', 'failed', recentRef)],
    );
    let markRecentStarted = () => {};
    const recentStarted = new Promise<void>((resolve) => {
      markRecentStarted = resolve;
    });
    const lookupError = { data: null, error: { message: 'lookup down' } };
    const uploadsIn = vi.fn(async (_column: string, ids: string[]) => {
      if (ids.includes(recentRef)) {
        markRecentStarted();
        return {
          data: [{ id: recentRef, storage_path: 'user-1/direct-uploads/overlap-recent.mp4', user_id: USER_ID, status: 'ready' }],
          error: null,
        };
      }
      await recentStarted;
      return lookupError;
    });
    const uploadsChain = { in: uploadsIn, eq: () => ({ maybeSingle: async () => lookupError }) };
    const mediaClient = {
      from: (table: string) => (table === 'video_uploads' ? { select: () => uploadsChain } : client.from()),
      storage: {
        from: () => ({
          createSignedUrl: async () => ({ data: { signedUrl: 'https://example.com/signed.mp4' }, error: null }),
        }),
      },
    };
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(mediaClient as never);

    const response = await GET(new Request('https://example.com/api/schedule/status'));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(uploadsIn.mock.calls.map(([, ids]) => ids)).toEqual([[upcomingRef], [recentRef]]);
    expect(body.upcoming[0].media).toMatchObject({ url: null, uploadId: upcomingRef });
    expect(body.recent[0].media).toMatchObject({ url: 'https://example.com/signed.mp4', uploadId: recentRef });
  });

});

describe('GET personaId filter', () => {
  const PERSONA_ID = '11111111-2222-4333-8444-555555555555';
  const ready = [
    { id: 'up-1', slot_at: '2026-09-25T10:00:00Z', status: 'ready', title: 'Next', schedule_id: 's1', error: null, published_at: null },
    { id: 'up-2', slot_at: '2026-09-26T10:00:00Z', status: 'ready', title: 'Next', schedule_id: 's1', error: null, published_at: null },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://example.com');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('restricts rows to that persona schedules', async () => {
    const client = mockViewPostsClient(
      [
        { id: 's1', persona_id: PERSONA_ID },
        { id: 's2', persona_id: '22222222-3333-4444-8555-666666666666' },
        { id: 's3', persona_id: null },
      ],
      [
        ...ready,
        { ...ready[0], id: 'other', schedule_id: 's2', slot_at: '2026-09-01T10:00:00Z' },
        { ...ready[0], id: 'none', schedule_id: 's3', slot_at: '2026-09-02T10:00:00Z' },
      ],
    );
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request(`https://example.com/api/schedule/status?limit=1&personaId=${PERSONA_ID}`));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.upcoming.map((slot: { id: string }) => slot.id)).toEqual(['up-1']);
    expect(body.upcoming[0]).not.toHaveProperty('persona_id');
    expect(body.hasAnyPost).toBe(true);
  });

  it('returns the requested persona rows to an API key', async () => {
    const client = mockViewPostsClient([{ id: 's1', persona_id: PERSONA_ID }], ready);
    mockAuthSession(
      { userId: USER_ID, accessToken: 'pe_live_key', isApiKey: true, keyId: 'key-1' },
      null,
    );
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request(`https://example.com/api/schedule/status?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.upcoming.map((slot: { id: string }) => slot.id)).toEqual(['up-1', 'up-2']);
    expect(body.hasAnyPost).toBe(true);
  });

  it('matches an uppercase personaId against the lowercase ids Postgres returns', async () => {
    const lower = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const client = mockViewPostsClient([{ id: 's1', persona_id: lower }], ready);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request(`https://example.com/api/schedule/status?personaId=${lower.toUpperCase()}`));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.upcoming.map((slot: { id: string }) => slot.id)).toEqual(['up-1', 'up-2']);
  });

  it('rejects a personaId that is not a UUID', async () => {
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    const response = await GET(new Request('https://example.com/api/schedule/status?personaId=ana'));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe('personaId must be a UUID.');
    expect(body.field).toBe('personaId');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('[GET /api/schedule/status] 400 personaId must be a UUID.'),
      expect.objectContaining({
        route: 'GET /api/schedule/status',
        field: 'personaId',
        personaIdKind: 'name-like',
        personaIdLength: 3,
      }),
    );
    const warnCalls = vi.mocked(logger.warn).mock.calls;
    const metadata = warnCalls.find((call) =>
      String(call[0]).includes('personaId must be a UUID.'),
    )?.[1] as Record<string, unknown>;
    expect(metadata).toBeDefined();
    expect(JSON.stringify(metadata)).not.toContain('"ana"');
    expect(Object.values(metadata)).not.toContain('ana');
  });

  it('rejects an invalid mediaUrls without personaId classification in the warning', async () => {
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    const response = await GET(new Request('https://example.com/api/schedule/status?mediaUrls=maybe'));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe('mediaUrls must be true or false.');
    expect(body.field).toBe('mediaUrls');
    const warnCalls = vi.mocked(logger.warn).mock.calls;
    const metadata = warnCalls.find((call) =>
      String(call[0]).includes('mediaUrls must be true or false.'),
    )?.[1] as Record<string, unknown>;
    expect(metadata).toBeDefined();
    expect(metadata).toMatchObject({ route: 'GET /api/schedule/status', field: 'mediaUrls' });
    expect(metadata).not.toHaveProperty('personaIdKind');
    expect(metadata).not.toHaveProperty('personaIdLength');
  });

  it('does not warn on a valid personaId', async () => {
    const client = mockViewPostsClient([{ id: 's1', persona_id: PERSONA_ID }], ready);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request(`https://example.com/api/schedule/status?personaId=${PERSONA_ID}`));
    expect(response.status).toBe(200);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

function mockFailingPostsClient(options: {
  upcoming?: unknown[];
  upcomingError?: unknown;
  recentError?: unknown;
  queueError?: unknown;
  queue?: unknown;
}) {
  let limitCalls = 0;
  const chain = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    contains: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn(async () => {
      const isUpcoming = limitCalls++ === 0;
      return {
        data: isUpcoming ? (options.upcoming ?? []) : [],
        error: isUpcoming ? (options.upcomingError ?? null) : (options.recentError ?? null),
      };
    }),
    then: (resolve: (value: unknown) => void) =>
      resolve({
        data: options.queue !== undefined ? options.queue : [],
        error: options.queueError ?? null,
      }),
  };
  const from = vi.fn(() => chain);
  return { from, chain };
}

function mockViewReadClient(result: { data: unknown; error: unknown }) {
  const chain = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    is: vi.fn().mockReturnThis(),
    or: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn(async () => result),
  };
  const from = vi.fn((_table: string) => chain);
  return { from, chain };
}

describe('GET failure handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function getWithFailures(options: {
    upcoming?: unknown[];
    upcomingError?: unknown;
    recentError?: unknown;
    queueError?: unknown;
    queue?: unknown;
  }) {
    const client = mockFailingPostsClient(options);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const response = await GET(new Request('https://example.com/api/schedule/status'));
    return { response, client };
  }

  function getPersonaFilteredWithResult(result: { data: unknown; error: unknown }) {
    const client = mockViewReadClient(result);
    mockAuthSession(
      { userId: USER_ID, accessToken: 'pe_live_key', isApiKey: true, keyId: 'key-1' },
      null,
    );
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    return GET(
      new Request('https://example.com/api/schedule/status?personaId=11111111-2222-4333-8444-555555555555'),
    ).then((response) => ({
      response,
      client,
    }));
  }

  it('returns 500 and scrubs secrets when the upcoming query fails', async () => {
    const { response } = await getWithFailures({ upcomingError: { message: 'failed at /srv/data/cache/clip.mp4 api_key=TEST_SECRET_DO_NOT_USE' } });
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, error: 'Failed to load schedule status.', code: 'INTERNAL_ERROR' });
    expect(typeof body.errorId).toBe('string');
    expect(logger.error).toHaveBeenCalledWith('[api/schedule/status] query failed', expect.objectContaining({ message: expect.stringContaining('<path>/clip.mp4') }), expect.objectContaining({ upcoming: expect.objectContaining({ message: expect.stringContaining('<path>/clip.mp4') }) }));
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain('/srv/data/cache/clip.mp4');
    expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain('TEST_SECRET_DO_NOT_USE');
  });

  it('returns 500 when the recent query fails', async () => {
    const { response } = await getWithFailures({ recentError: { message: 'db down' } });
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, error: 'Failed to load schedule status.', code: 'INTERNAL_ERROR' });
    expect(typeof body.errorId).toBe('string');
  });

  it('returns 500 when a persona-filtered read fails, without falling back to the plain table', async () => {
    const { response, client } = await getPersonaFilteredWithResult({
      data: null,
      error: { message: 'db down' },
    });
    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body).toMatchObject({ success: false, error: 'Failed to load schedule status.', code: 'INTERNAL_ERROR' });
    expect(typeof body.errorId).toBe('string');
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[GET /api/schedule/status] 500 Failed to load schedule status.'),
      undefined,
      expect.objectContaining({ route: 'GET /api/schedule/status', code: 'INTERNAL_ERROR' }),
    );
    expect(client.from).not.toHaveBeenCalledWith('scheduled_posts');
  });

  it('treats a null persona-filtered result as no posts', async () => {
    const { response, client } = await getPersonaFilteredWithResult({ data: null, error: null });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ success: true, upcoming: [], recent: [], hasAnyPost: false });
    expect(client.from).not.toHaveBeenCalledWith('scheduled_posts');
  });

  it('treats null query data as empty lists', async () => {
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      contains: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn(async () => ({ data: null, error: null })),
      then: (resolve: (value: unknown) => void) => resolve({ data: null, error: null }),
    };
    const client = { from: vi.fn(() => chain) };
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request('https://example.com/api/schedule/status'));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ success: true, upcoming: [], recent: [], hasAnyPost: false });
  });

});

describe('GET range mode', () => {
  const FROM = '2026-11-01T00:00:00.000Z';
  const TO = '2026-12-01T00:00:00.000Z';
  const url = `https://example.com/api/schedule/status?from=${FROM}&to=${TO}`;

  const SCHEDULE_ROW = {
    persona_id: 'p1',
    providers: ['youtube'],
    ...Object.fromEntries(Object.values(SCHEDULE_ACCOUNT_COLUMNS).map((column) => [column, []])),
    youtube_account_ids: ['yt-1'],
  };

  function mockRangeClient(rows: unknown[], error: unknown = null, schedulesError: unknown = null, dismissalsResult: { data: unknown; error: unknown } = { data: [], error: null }, mutesResult: { data: unknown; error: unknown } = { data: [], error: null }) {
    const scheduleIdReads: string[][] = [];
    const schedulesChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn(async (_column: string, ids: string[]) => {
        scheduleIdReads.push(ids);
        if (schedulesError !== null) return { data: null, error: schedulesError };
        return { data: ids.filter((id) => id !== 'gone').map((id) => ({ ...SCHEDULE_ROW, id })), error: null };
      }),
    };
    const dismissalsChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn(async () => dismissalsResult),
    };
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      contains: vi.fn().mockReturnThis(),
      or: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lt: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn(async () => ({ data: rows, error })),
      range: vi.fn(async (from: number, to: number) => ({
        data: error === null ? rows.slice(from, Math.min(to + 1, from + SERVER_ROW_CAP)) : null,
        error,
      })),
      then: (resolve: (value: unknown) => void) =>
        resolve({ data: [{ provider_account_id: 'yt-1', account_name: 'Channel One' }], error: null }),
    };
    const mutesChain = { select: vi.fn().mockReturnThis(), eq: vi.fn(async () => mutesResult) };
    const from = vi.fn((table: string) => {
      if (table === 'schedules') return schedulesChain;
      if (table === 'slot_attention_dismissals') return dismissalsChain;
      if (table === 'attention_mutes') return mutesChain;
      return chain;
    });
    return { from, chain, schedulesChain, dismissalsChain, mutesChain, scheduleIdReads };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthSession({ userId: USER_ID, accessToken: 't' }, null);
  });

  it('returns every status in [from, to) as slots for the owner', async () => {
    const rows = [
      { id: 'a', slot_at: '2026-11-02T10:00:00Z', status: 'ready', title: 'A', schedule_id: 's1', error: null, published_at: null},
      { id: 'b', slot_at: '2026-11-03T10:00:00Z', status: 'published', title: 'B', schedule_id: 's1', error: null, published_at: null},
      { id: 'c', slot_at: '2026-11-04T10:00:00Z', status: 'expired', title: 'C', schedule_id: 's1', error: null, published_at: null},
      { id: 'd', slot_at: '2026-11-05T10:00:00Z', status: 'pending', title: 'D', schedule_id: 's1', error: null, published_at: null},
    ];
    const client = mockRangeClient(rows);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);

    const response = await GET(new Request(url));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(ListPostsInRangeResponseSchema.safeParse(body).success).toBe(true);
    expect(body.truncated).toBe(false);
    expect(body.slots.map((s: { id: string; status: string }) => [s.id, s.status])).toEqual([
      ['a', 'ready'],
      ['b', 'published'],
      ['c', 'expired'],
      ['d', 'pending'],
    ]);
    expect(RANGE_STATUSES).toContain('expired');
    expect(RANGE_STATUSES).toContain('pending');
    expect(body.upcoming).toBeUndefined();
    expect(client.chain.eq).toHaveBeenCalledWith('user_id', USER_ID);
    expect(client.chain.gte).toHaveBeenCalledWith('slot_at', FROM);
    expect(client.chain.lt).toHaveBeenCalledWith('slot_at', TO);
    expect(client.chain.in).toHaveBeenCalledWith('status', [...RANGE_STATUSES]);
  });

  it('sends a browser the persona, networks and accounts of each post, read for the posts it returns', async () => {
    const slot = { slot_at: '2026-11-02T10:00:00Z', status: 'ready', title: 'A', error: null, published_at: null };
    const client = mockRangeClient([
      { ...slot, id: 'a', schedule_id: 's1' },
      { ...slot, id: 'b', schedule_id: 's1' },
      { ...slot, id: 'c', schedule_id: 'gone' },
    ]);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);

    const body = await (await GET(new Request(url))).json();

    const schedule = { personaId: 'p1', providers: ['youtube'], accountIds: ['yt-1'] };
    expect(body.slots.map((row: { schedule: unknown }) => row.schedule)).toEqual([schedule, schedule, null]);
    expect(client.scheduleIdReads).toEqual([['s1', 'gone']]);
    expect(client.schedulesChain.eq).toHaveBeenCalledWith('user_id', USER_ID);
  });

  it('sends a browser the target legs of each post schedule and the legs of a missing schedule as empty', async () => {
    const slot = { slot_at: '2026-11-02T10:00:00Z', status: 'ready', title: 'A', error: null, published_at: null };
    const client = mockRangeClient([
      { ...slot, id: 'a', schedule_id: 's1' },
      { ...slot, id: 'c', schedule_id: 'gone' },
    ]);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);

    const body = await (await GET(new Request(url))).json();

    expect(body.slots.map((row: { targetLegs: unknown }) => row.targetLegs)).toEqual([
      [{ provider: 'youtube', accountId: 'yt-1' }],
      [],
    ]);
  });

  it('sends machine callers no target legs and reads no schedules for them', async () => {
    const rows = [{ id: 'a', slot_at: '2026-11-02T10:00:00Z', status: 'ready', title: 'A', schedule_id: 's1', error: null, published_at: null }];
    const client = mockRangeClient(rows);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_k', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const body = await (await GET(new Request(url))).json();

    expect(body.slots[0].targetLegs).toEqual([]);
    expect(client.from).not.toHaveBeenCalledWith('schedules');
  });

  it('serves the dismissals of the returned slots mapped to camelCase', async () => {
    const rows = [{ id: 'a', slot_at: '2026-11-02T10:00:00Z', status: 'failed', title: 'A', schedule_id: 's1', error: null, published_at: null }];
    const client = mockRangeClient(rows, null, null, {
      data: [{ slot_id: 'a', provider: 'youtube', account_id: 'yt-1', code: 'upload_limit' }],
      error: null,
    });
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);

    const body = await (await GET(new Request(url))).json();

    expect(body.dismissals).toEqual([{ slotId: 'a', provider: 'youtube', accountId: 'yt-1', code: 'upload_limit' }]);
    expect(client.dismissalsChain.eq).toHaveBeenCalledWith('user_id', USER_ID);
    expect(client.dismissalsChain.in).toHaveBeenCalledWith('slot_id', ['a']);
  });

  it('serves the owner mutes, also when the range has no slots, and none when the read fails', async () => {
    const mute = { provider: 'youtube', account_id: 'yt-9', code: 'upload_limit' };
    const client = mockRangeClient([], null, null, undefined, { data: [mute], error: null });
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
    const body = await (await GET(new Request(url))).json();
    expect(body.mutes).toEqual([{ provider: 'youtube', accountId: 'yt-9', code: 'upload_limit', accountName: null }]);
    expect(client.mutesChain.eq).toHaveBeenCalledWith('user_id', USER_ID);

    const failing = mockRangeClient([], null, null, undefined, { data: null, error: { message: 'boom' } });
    vi.mocked(createSupabaseServerClient).mockResolvedValue(failing as never);
    expect((await (await GET(new Request(url))).json()).mutes).toEqual([]);
  });

  it('answers empty dismissals when the dismissals read fails or returns nothing', async () => {
    const rows = [{ id: 'a', slot_at: '2026-11-02T10:00:00Z', status: 'failed', title: 'A', schedule_id: 's1', error: null, published_at: null }];
    const failing = mockRangeClient(rows, null, null, { data: null, error: { message: 'boom' } });
    vi.mocked(createSupabaseServerClient).mockResolvedValue(failing as never);
    const failedBody = await (await GET(new Request(url))).json();
    expect(failedBody.dismissals).toEqual([]);

    const empty = mockRangeClient(rows, null, null, { data: null, error: null });
    vi.mocked(createSupabaseServerClient).mockResolvedValue(empty as never);
    const emptyBody = await (await GET(new Request(url))).json();
    expect(emptyBody.dismissals).toEqual([]);
  });

  it('serves the mediaRef of each range row and nulls an empty or missing one', async () => {
    const base = { slot_at: '2026-11-02T10:00:00Z', status: 'failed', title: 'A', schedule_id: 's1', error: null, published_at: null, media_kind: null, media_content_type: null };
    const client = mockRangeClient([
      { ...base, id: 'a', media_ref: 'upload-9' },
      { ...base, id: 'b', media_ref: '' },
      { ...base, id: 'c', media_ref: null },
    ]);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);

    const body = await (await GET(new Request(url))).json();

    expect(body.slots.map((row: { mediaRef: unknown }) => row.mediaRef)).toEqual(['upload-9', null, null]);
  });

  it('answers 500 when the schedules of the posts cannot be read', async () => {
    const rows = [{ id: 'a', slot_at: '2026-11-02T10:00:00Z', status: 'ready', title: 'A', schedule_id: 's1', error: null, published_at: null }];
    vi.mocked(createSupabaseServerClient).mockResolvedValue(mockRangeClient(rows, null, { message: 'boom' }) as never);

    const response = await GET(new Request(url));

    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ success: false, code: 'INTERNAL_ERROR' });
    expect(logger.error).toHaveBeenCalledWith(
      '[api/schedule/status] schedules read failed',
      expect.objectContaining({ message: 'slot schedules read failed: boom' }),
    );
  });

  it.each([
    ['api key', { userId: USER_ID, accessToken: 'pe_k', isApiKey: true }],
    ['oauth', { userId: USER_ID, accessToken: 'oauth', isOAuth: true }],
  ])('leaves the range answer of %s callers as it was', async (_name, auth) => {
    const rows = [{ id: 'a', slot_at: '2026-11-02T10:00:00Z', status: 'ready', title: 'A', schedule_id: 's1', error: null, published_at: null }];
    const client = mockRangeClient(rows);
    mockAuthSession(auth, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const body = await (await GET(new Request(url))).json();

    expect(body.slots[0]).not.toHaveProperty('schedule');
    expect(client.from).not.toHaveBeenCalledWith('schedules');
  });


  it('serves media with its uploadId on range rows', async () => {
    const rows = [
      {
        id: 'a', slot_at: '2026-11-02T10:00:00Z', status: 'published', title: 'A', schedule_id: 's1',
        error: null, published_at: '2026-11-02T10:00:00Z',
        media_kind: 'upload', media_ref: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', media_content_type: 'video/mp4',
      },
      {
        id: 'b', slot_at: '2026-11-03T10:00:00Z', status: 'ready', title: 'B', schedule_id: 's1',
        error: null, published_at: null, media_kind: null, media_ref: null, media_content_type: null,
      },
    ];
    const client = mockRangeClient(rows);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_test_key', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request(url));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(ListPostsInRangeResponseSchema.safeParse(body).success).toBe(true);
    expect(body.slots[0].media.uploadId).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(body.slots[1].media).toBeNull();
    expect(body.slots[0].media_ref).toBeUndefined();
    const selects = client.chain.select.mock.calls.map((call) => String(call[0]));
    expect(selects.some((select) => select.includes('media_ref'))).toBe(true);
  });

  it('flags truncation instead of silently cutting past the cap', async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({
      id: `p${i}`, slot_at: '2026-11-02T10:00:00Z', status: 'published', title: null, schedule_id: 's1',
      error: null, published_at: null}));
    const client = mockRangeClient(rows);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);

    const body = await (await GET(new Request(url))).json();

    expect(client.chain.range.mock.calls).toEqual([[0, 999], [1000, 1000]]);
    expect(body.slots).toHaveLength(1000);
    expect(body.truncated).toBe(true);
  });

  it.each([
    [1000, false],
    [1001, true],
  ])('reports truncated honestly for a range of %i slots past the 1000-row server cap', async (total, truncated) => {
    const start = Date.parse(FROM);
    const client = mockViewPostsClient(
      [{ id: 's1', persona_id: null }],
      Array.from({ length: total }, (_, index) => ({
        id: `post-${String(index).padStart(4, '0')}`,
        slot_at: new Date(start + index * 60_000).toISOString(),
        status: 'published', title: null, schedule_id: 's1', error: null, published_at: null,
      })),
    );
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
    const body = await (await GET(new Request(url))).json();
    expect(body.slots).toHaveLength(1000);
    expect(body.truncated).toBe(truncated);
  });

  it('answers 400 on a malformed range before touching auth or the database', async () => {
    const response = await GET(new Request('https://example.com/api/schedule/status?from=nope&to=nope'));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe('from and to must be ISO-8601 timestamps with a UTC offset.');
    expect(body.field).toBe('range');
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('[GET /api/schedule/status] 400 from and to must be ISO-8601 timestamps with a UTC offset.'),
      expect.objectContaining({ route: 'GET /api/schedule/status', field: 'range' }),
    );
    expect(requireSupabaseSession).not.toHaveBeenCalled();
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
  });

  it('answers 400 when the range is combined with limit', async () => {
    const response = await GET(new Request(`${url}&limit=5`));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe('limit cannot be combined with from/to.');
  });

  it('logs and answers 500 when the range query fails', async () => {
    const client = mockRangeClient([], { message: 'boom' });
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
    const response = await GET(new Request(url));
    expect(response.status).toBe(500);
    expect(logger.error).toHaveBeenCalledWith('[api/schedule/status] range query failed', { message: 'boom' });
    expect(await response.json()).toMatchObject({
      success: false,
      error: 'Failed to load schedule status.',
      code: 'INTERNAL_ERROR',
    });
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('[GET /api/schedule/status] 500 Failed to load schedule status.'),
      undefined,
      expect.objectContaining({ route: 'GET /api/schedule/status', code: 'INTERNAL_ERROR' }),
    );
  });

  it('restricts range mode to the requested persona schedules', async () => {
    const slot = { slot_at: '2026-11-02T10:00:00Z', status: 'ready', title: 'A', error: null, published_at: null };
    const personaId = '11111111-2222-4333-8444-555555555555';
    const client = mockViewPostsClient(
      [{ id: 's1', persona_id: personaId }, { id: 's2', persona_id: '22222222-3333-4444-8555-666666666666' }, { id: 's3', persona_id: null }],
      [{ ...slot, id: 'own', schedule_id: 's1' }, { ...slot, id: 'other', schedule_id: 's2' }, { ...slot, id: 'unassigned', schedule_id: 's3' }],
    );
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_k', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);

    const response = await GET(new Request(`${url}&personaId=${personaId}`));

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.slots.map((row: { id: string }) => row.id)).toEqual(['own']);
  });

  it.each([
    ['api key', { userId: USER_ID, accessToken: 'pe_k', isApiKey: true }],
    ['oauth', { userId: USER_ID, accessToken: 'oauth', isOAuth: true }],
  ])('rejects a machine range over 30 days for %s callers', async (_name, auth) => {
    const client = mockRangeClient([]);
    mockAuthSession(auth, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const response = await GET(new Request('https://example.com/api/schedule/status?from=2026-11-01T00:00:00.000Z&to=2026-12-02T00:00:00.000Z'));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe('The range cannot exceed 30 days.');
    expect(body.field).toBe('range');
    expect(client.chain.range).not.toHaveBeenCalled();
  });

  it('rejects a machine range over 62 days with the 30-day machine cap message', async () => {
    const client = mockRangeClient([]);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_k', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const response = await GET(new Request('https://example.com/api/schedule/status?from=2026-08-01T00:00:00.000Z&to=2026-12-01T00:00:00.000Z'));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe('The range cannot exceed 30 days.');
    expect(body.field).toBe('range');
    expect(client.chain.limit).not.toHaveBeenCalled();
  });

  it('accepts a machine range of exactly 30 days', async () => {
    const client = mockRangeClient([]);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_k', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const response = await GET(new Request(url));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, slots: [], truncated: false, dismissals: [] });
  });

  it('says the month is cut when the database itself stops at 1000 rows', async () => {
    const rows = Array.from({ length: 1461 }, (_, i) => ({
      id: `slot-${i}`, slot_at: '2026-11-02T10:00:00Z', status: 'ready', title: 'A', schedule_id: 's1', error: null, published_at: null,
    }));
    const client = mockRangeClient(rows);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);

    const body = await (await GET(new Request(url))).json();

    expect(body.slots).toHaveLength(1000);
    expect(body.truncated).toBe(true);
    expect(client.chain.range.mock.calls).toEqual([[0, 999], [1000, 1000]]);
  });

  it('caps a machine range at 200 slots with truncated=true', async () => {
    const rows = Array.from({ length: 201 }, (_, i) => ({
      id: `p${i}`, slot_at: '2026-11-02T10:00:00Z', status: 'published', title: null, schedule_id: 's1',
      error: null, published_at: null }));
    const client = mockRangeClient(rows);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_k', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const body = await (await GET(new Request(url))).json();
    expect(client.chain.range.mock.calls).toEqual([[0, 200]]);
    expect(body.slots).toHaveLength(200);
    expect(body.truncated).toBe(true);
  });

  it('still serves a 42-day browser calendar range', async () => {
    const client = mockRangeClient([]);
    vi.mocked(createSupabaseServerClient).mockResolvedValue(client as never);
    const response = await GET(new Request('https://example.com/api/schedule/status?from=2026-11-01T00:00:00.000Z&to=2026-12-13T00:00:00.000Z'));
    expect(response.status).toBe(200);
    expect(client.chain.range.mock.calls).toEqual([[0, 999]]);
  });

  it('adds publishLinks and nativeAccounts to range rows in one labels query', async () => {
    const native = { network: 'youtube', remoteId: 'vid-1', publishAt: '2026-11-02T10:00:00.000Z', syncedVersion: 1, status: 'scheduled', remoteUrl: 'https://www.youtube.com/watch?v=vid-1' };
    const rows = [
      { id: 'a', slot_at: '2026-11-02T10:00:00Z', status: 'published', title: 'A', schedule_id: 's1', error: null, published_at: '2026-11-02T10:00:00Z',
        publish_outcomes: [{ provider: 'youtube', accountId: 'yt-1', status: 'published', videoUrl: 'https://www.youtube.com/watch?v=vid-1', native }] },
      { id: 'b', slot_at: '2026-11-03T10:00:00Z', status: 'ready', title: 'B', schedule_id: 's1', error: null, published_at: null,
        publish_outcomes: [{ provider: 'youtube', accountId: 'yt-1', status: 'published', videoUrl: 'https://www.youtube.com/watch?v=vid-2', native }] },
    ];
    const client = mockRangeClient(rows);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_k', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const response = await GET(new Request(url));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(ListPostsInRangeResponseSchema.safeParse(body).success).toBe(true);
    expect(body.slots[0].publishLinks).toEqual([{ provider: 'youtube', url: 'https://www.youtube.com/watch?v=vid-1', accountId: 'yt-1' }]);
    expect(body.slots[0].nativeAccounts).toEqual([{
      provider: 'youtube', accountId: 'yt-1', accountLabel: 'Channel One', status: 'scheduled',
      publishAt: '2026-11-02T10:00:00.000Z', remoteUrl: 'https://www.youtube.com/watch?v=vid-1',
      outOfSyncReason: null, canResync: false,
    }]);
    expect(body.slots[1].publishLinks).toEqual([]);
    expect(body.slots[1].nativeAccounts).toHaveLength(1);
    expect(client.from.mock.calls.filter((call) => call[0] === 'social_accounts')).toHaveLength(1);
  });

  it('returns empty slots when the requested persona has no schedules in range mode', async () => {
    const client = mockViewPostsClient([{ id: 's2', persona_id: '22222222-3333-4444-8555-666666666666' }], [{ id: 'other', slot_at: '2026-11-02T10:00:00Z', status: 'ready', title: 'A', schedule_id: 's2', error: null, published_at: null }]);
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_k', isApiKey: true }, null);
    vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
    const body = await (await GET(new Request(`${url}&personaId=11111111-2222-4333-8444-555555555555`))).json();
    expect(body).toEqual({ success: true, slots: [], truncated: false, dismissals: [] });
  });
});

describe('GET on accounts past one page of schedules', () => {
  const OWN = '11111111-2222-4333-8444-555555555555';
  const OTHER = '22222222-3333-4444-8555-666666666666';
  const START = Date.parse('2026-01-01T00:00:00Z');
  const TOTAL = SERVER_ROW_CAP + 500;
  const slotAt = (index: number) => new Date(START + index * 3_600_000).toISOString();
  const schedules = Array.from({ length: TOTAL }, (_, index) => ({ id: `s${index}`, persona_id: index % 2 === 0 ? OWN : OTHER }));
  const posts = schedules.map((schedule, index) => ({
    id: `post-${index}`, slot_at: slotAt(index), status: 'published', title: null, schedule_id: schedule.id,
    error: null, published_at: slotAt(index),
  }));

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(createSupabaseServiceClient).mockReturnValue(mockViewPostsClient(schedules, posts) as never);
  });

  it.each([
    ['a persona filter', { isApiKey: true }, `&personaId=${OWN}`],
  ])('lists the newest posts of the persona for %s', async (_name, auth, filter) => {
    mockAuthSession({ userId: USER_ID, accessToken: 'pe_k', ...auth }, null);
    const newest = [TOTAL - 2, TOTAL - 4, TOTAL - 6].map((index) => `post-${index}`);

    const list = await GET(new Request(`https://example.com/api/schedule/status?limit=3${filter}`));
    expect(list.status).toBe(200);
    const listed = await list.json();
    expect(listed.recent.map((slot: { id: string }) => slot.id)).toEqual(newest);
    expect(listed.hasAnyPost).toBe(true);

    const range = await GET(new Request(`https://example.com/api/schedule/status?from=${slotAt(TOTAL - 6)}&to=${slotAt(TOTAL)}${filter}`));
    expect(range.status).toBe(200);
    expect((await range.json()).slots.map((slot: { id: string }) => slot.id)).toEqual(newest.reverse());
  });
});
