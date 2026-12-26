import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  applyRateLimit: vi.fn(async () => null),
}));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/request-auth', () => ({ requireSupabaseSession: vi.fn() }));
vi.mock('@/lib/posthog-server', () => ({ getPostHogServer: vi.fn(() => null) }));
vi.mock('@/lib/logger', () => ({
  logger: { warn: vi.fn(() => 'warn-id'), error: vi.fn(() => 'error-id'), info: vi.fn(), debug: vi.fn() },
}));

import { ListSchedulesResponseSchema } from '@/lib/contracts/schedule';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { GET } from '../route';

const USER_ID = '99999999-9999-4999-8999-999999999999';
const PERSONA_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const EMPTY_COLUMNS = {
  providers: [], youtube_account_ids: [], instagram_account_ids: [], linkedin_account_ids: [], bluesky_account_ids: [],
  threads_account_ids: [], facebook_account_ids: [], pinterest_account_ids: [], pinterest_board_id: null,
  threespeak_account_ids: [], fanvue_account_ids: [], telegram_account_ids: [],
  tumblr_account_ids: [], ghost_account_ids: [], wordpress_account_ids: [], blogger_account_ids: [],
  mastodon_account_ids: [], devto_account_ids: [], hashnode_account_ids: [], days_of_week: null, start_hour: null,
  end_hour: null, posts_per_day: 1, timezone: 'UTC', active: true, publish_mode: 'scheduled',
};

function idOf(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
}

function row(index: number, personaId: string | null = null) {
  return { id: idOf(index), persona_id: personaId, created_at: `2026-10-01T00:00:00.${String(index).padStart(6, '0')}+00:00`, ...EMPTY_COLUMNS };
}

type Call = [method: string, ...args: unknown[]];

function fakeTable(answers: { page?: unknown[] | null; count?: number | null; pageError?: unknown; countError?: unknown }) {
  const queries: Call[][] = [];
  const from = vi.fn((table: string) => {
    const calls: Call[] = [['from', table]];
    queries.push(calls);
    let isCount = false;
    const builder: Record<string, unknown> = {
      select: (columns: string, options?: { head?: boolean }) => {
        isCount = options?.head === true;
        calls.push(options === undefined ? ['select', columns] : ['select', columns, options]);
        return builder;
      },
      then: (resolve: (answer: unknown) => void) =>
        resolve(
          isCount
            ? { data: null, error: answers.countError ?? null, count: answers.count ?? null }
            : { data: answers.page ?? null, error: answers.pageError ?? null },
        ),
    };
    for (const method of ['eq', 'or', 'lte', 'order', 'limit']) {
      builder[method] = (...args: unknown[]) => {
        calls.push([method, ...args]);
        return builder;
      };
    }
    return builder;
  });
  vi.mocked(createSupabaseServiceClient).mockReturnValue({ from } as never);
  return queries;
}

function asKey() {
  vi.mocked(requireSupabaseSession).mockResolvedValue({
    auth: { userId: USER_ID, accessToken: 'key', isApiKey: true },
    error: null,
  });
}

function get(query: string): Promise<Response> {
  return GET(new Request(`http://localhost/api/schedule${query}`));
}

function filtersOf(calls: Call[]): Call[] {
  return calls.filter(([method]) => method === 'eq' || method === 'or' || method === 'lte');
}

describe('GET /api/schedule paging', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    asKey();
  });

  it('without paging parameters keeps the full oldest-first answer, with no extra fields', async () => {
    const queries = fakeTable({ page: [row(1), row(2)] });
    const body = await (await get('')).json();
    expect(body).toEqual({ success: true, schedules: [row(1), row(2)] });
    expect(queries).toHaveLength(1);
    expect(queries[0]?.slice(2)).toEqual([['eq', 'user_id', USER_ID], ['order', 'created_at', { ascending: true }]]);
  });

  it('answers the newest rows, the full total and the cursor of the next page', async () => {
    const queries = fakeTable({ page: [row(5), row(4), row(3)], count: 5 });
    const res = await get('?limit=2');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(ListSchedulesResponseSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({
      success: true,
      schedules: [row(5), row(4)],
      total: 5,
      nextBefore: `2026-10-01T00:00:00.000004+00:00_${idOf(4)}`,
    });
    expect(queries).toHaveLength(2);
    expect(queries[0]?.slice(-3)).toEqual([
      ['order', 'created_at', { ascending: false }],
      ['order', 'id', { ascending: false }],
      ['limit', 3],
    ]);
  });

  it('answers nextBefore null on the last page', async () => {
    fakeTable({ page: [row(2), row(1)], count: 2 });
    expect(await (await get('?limit=2')).json()).toMatchObject({ total: 2, nextBefore: null });
  });

  it('continues after the cursor, and counts every schedule, not only the older ones', async () => {
    const queries = fakeTable({ page: [row(3)], count: 5 });
    const cursor = `2026-10-01T00:00:00.000004+00:00_${idOf(4)}`;
    const body = await (await get(`?limit=2&before=${encodeURIComponent(cursor)}`)).json();
    expect(body).toMatchObject({ total: 5, nextBefore: null });
    expect(filtersOf(queries[0] ?? [])).toEqual([
      ['eq', 'user_id', USER_ID],
      ['lte', 'created_at', '2026-10-01T00:00:00.000004+00:00'],
      ['or', `created_at.lt."2026-10-01T00:00:00.000004+00:00",id.lt.${idOf(4)}`],
    ]);
    expect(filtersOf(queries[1] ?? [])).toEqual([['eq', 'user_id', USER_ID]]);
  });

  it('filters the rows and the total in SQL for a persona filter', async () => {
    const queries = fakeTable({ page: [], count: 0 });
    expect((await get(`?limit=20&personaId=${PERSONA_A}`)).status).toBe(200);
    expect(queries.map(filtersOf)).toEqual([
      [['eq', 'user_id', USER_ID], ['eq', 'persona_id', PERSONA_A]],
      [['eq', 'user_id', USER_ID], ['eq', 'persona_id', PERSONA_A]],
    ]);
  });

  it('breaks a created_at tie by id, so same-instant rows are neither skipped nor repeated', async () => {
    const sameInstant = '2026-10-01T00:00:00.000000+00:00';
    const tied = (index: number) => ({ ...row(index), created_at: sameInstant });
    const queries = fakeTable({ page: [tied(2), tied(1)], count: 3 });
    const cursor = `${sameInstant}_${idOf(3)}`;
    const body = await (await get(`?limit=2&before=${encodeURIComponent(cursor)}`)).json();
    expect(body).toMatchObject({ total: 3, nextBefore: null });
    expect(body.schedules.map((schedule: { id: string }) => schedule.id)).toEqual([idOf(2), idOf(1)]);
    expect(filtersOf(queries[0] ?? [])).toEqual([
      ['eq', 'user_id', USER_ID],
      ['lte', 'created_at', sameInstant],
      ['or', `created_at.lt."${sameInstant}",id.lt.${idOf(3)}`],
    ]);
    expect(queries[0]?.slice(-3)).toEqual([
      ['order', 'created_at', { ascending: false }],
      ['order', 'id', { ascending: false }],
      ['limit', 3],
    ]);
  });

  it('answers an empty page with the real total and nextBefore null after the last cursor', async () => {
    fakeTable({ page: [], count: 5 });
    const cursor = `2026-10-01T00:00:00.000001+00:00_${idOf(1)}`;
    const body = await (await get(`?limit=2&before=${encodeURIComponent(cursor)}`)).json();
    expect(body).toEqual({ success: true, schedules: [], total: 5, nextBefore: null });
  });

  it.each([
    '?limit=0', '?limit=101', '?limit=1.5', '?limit=abc', '?limit=',
    `?personaId=${PERSONA_A}`,
    '?limit=20&personaId=Maria',
    '?limit=20&before=yesterday',
    `?limit=20&before=2026-02-30T00:00:00Z_${idOf(1)}`,
    `?limit=20&before=2026-02-20T00:00:00Z",id.not.is.null_${idOf(1)}`,
  ])('refuses %s before any query', async (query) => {
    const queries = fakeTable({});
    expect((await get(query)).status).toBe(400);
    expect(queries).toHaveLength(0);
  });

  it.each([
    { name: 'the page', answers: { pageError: { message: 'boom' }, count: 1 } },
    { name: 'the count', answers: { page: [row(1)], countError: { message: 'boom' } } },
    { name: 'a count without a number', answers: { page: [row(1)], count: null } },
  ])('answers 500 instead of a partial page when $name fails', async ({ answers }) => {
    fakeTable(answers);
    expect((await get('?limit=20')).status).toBe(500);
  });
});
