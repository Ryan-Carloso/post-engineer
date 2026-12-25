import { describe, expect, it, vi } from 'vitest';
import { PostEngineerClient } from '../client.js';
import { parseListSchedulesQuery, scheduleCursor, SCHEDULE_LIST_MAX_LIMIT } from '../contracts/schedule.js';
import { SOCIAL_PROVIDERS } from '../contracts/providers.js';
import { ListSchedulesSchema } from '../schedule-shapes.js';
import { handleListSchedules } from '../tools.js';

const ANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BIA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PERSONA_REST = {
  createdAt: '2026-10-01T00:00:00Z', aiLabel: false,
  boundAccounts: Object.fromEntries(SOCIAL_PROVIDERS.map((provider) => [provider, []])),
};
const PERSONAS = { authenticated: true, personas: [{ id: ANA, name: 'Ana' }, { id: BIA, name: 'Bia' }].map((persona) => ({ ...persona, ...PERSONA_REST })) };

function row(index: number) {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    persona_id: index % 2 === 0 ? ANA : BIA,
    created_at: `2026-10-01T00:00:00.${String(index).padStart(6, '0')}+00:00`,
    providers: ['youtube'], youtube_account_ids: ['yt-1'], instagram_account_ids: [], linkedin_account_ids: [],
    bluesky_account_ids: [], threads_account_ids: [], facebook_account_ids: [], pinterest_account_ids: [],
    pinterest_board_id: null, threespeak_account_ids: [], rumble_account_ids: [], fanvue_account_ids: [],
    telegram_account_ids: [], tumblr_account_ids: [], ghost_account_ids: [], wordpress_account_ids: [],
    blogger_account_ids: [], mastodon_account_ids: [], devto_account_ids: [], hashnode_account_ids: [],
    days_of_week: null, start_hour: null, end_hour: null, posts_per_day: 1, timezone: 'UTC', active: true,
    publish_mode: 'scheduled',
  };
}

const OLDEST_FIRST = Array.from({ length: 50 }, (_, index) => row(index + 1));

function currentServer(url: URL): unknown {
  const parsed = parseListSchedulesQuery(url.searchParams);
  if (!parsed.ok) throw new Error(parsed.error);
  if (parsed.query === null) return { success: true, schedules: OLDEST_FIRST };
  const { limit, before, personaId } = parsed.query;
  const matching = OLDEST_FIRST.filter((item) => personaId === undefined || item.persona_id === personaId).reverse();
  const older = matching.filter((item) => before === undefined || item.id < before.id);
  const schedules = older.slice(0, limit);
  const last = schedules.at(-1);
  return {
    success: true,
    schedules,
    total: matching.length,
    nextBefore: older.length > limit && last !== undefined ? scheduleCursor(last) : null,
  };
}

function serverBeforePaging(): unknown {
  return { success: true, schedules: OLDEST_FIRST };
}

function connect(schedules: (url: URL) => unknown, personas: () => unknown = () => PERSONAS) {
  const requested: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = new URL(input);
    if (url.pathname === '/api/schedule') requested.push(url.search);
    const body = url.pathname === '/api/schedule' ? schedules(url) : personas();
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  }));
  return { client: new PostEngineerClient({ apiKey: 'k', baseUrl: 'http://127.0.0.1:1' }), requested };
}

interface Listed {
  schedules: { scheduleId: string; persona?: string }[];
  schedulesTotal: number;
  nextBefore: string | null;
  persona?: string;
  personaId?: string;
}

async function list(client: PostEngineerClient, args: Record<string, unknown> = {}): Promise<Listed> {
  const response = await handleListSchedules(client, args);
  const block = response.content[0];
  const text = block?.type === 'text' ? block.text : '';
  expect(response.isError, text).toBeFalsy();
  return JSON.parse(text) as Listed;
}

const ids = (listed: Listed) => listed.schedules.map((schedule) => schedule.scheduleId);
const newestIds = (from: number, to: number) => OLDEST_FIRST.map((item) => item.id).reverse().slice(from, to);

describe.each([
  ['a server that pages', currentServer],
  ['a server older than the paging parameters', serverBeforePaging],
])('schedules (action: list) against %s', (_name, server) => {
  it('answers the 20 newest, the honest total and where the next page starts', async () => {
    const listed = await list(connect(server).client);
    expect(ids(listed)).toEqual(newestIds(0, 20));
    expect(listed).toMatchObject({ schedulesTotal: 50, nextBefore: scheduleCursor(row(31)) });
    expect(listed.schedules[0]?.persona).toBe('Ana');
    expect(listed).not.toHaveProperty('total');
  });

  it('walks every schedule exactly once by passing nextBefore back', async () => {
    const { client } = connect(server);
    const seen: string[] = [];
    const pageSizes: number[] = [];
    let before: string | null | undefined;
    while (before !== null && pageSizes.length < 5) {
      const listed: Listed = await list(client, before === undefined ? { limit: 15 } : { limit: 15, before });
      seen.push(...ids(listed));
      pageSizes.push(listed.schedules.length);
      expect(listed.schedulesTotal).toBe(50);
      before = listed.nextBefore;
    }
    expect(pageSizes).toEqual([15, 15, 15, 5]);
    expect(seen).toEqual(newestIds(0, 50));
  });

  it('pages one persona, with the total of that persona', async () => {
    const listed = await list(connect(server).client, { persona: 'ana', limit: 10 });
    expect(listed.schedules).toHaveLength(10);
    expect(new Set(listed.schedules.map((schedule) => schedule.persona))).toEqual(new Set(['Ana']));
    expect(listed).toMatchObject({ schedulesTotal: 25, persona: 'Ana', personaId: ANA });
  });

  it('answers an empty last page for an account with nothing scheduled', async () => {
    const listed = await list(connect(() => ({ success: true, schedules: [], ...(server === currentServer ? { total: 0, nextBefore: null } : {}) })).client);
    expect(listed).toMatchObject({ schedules: [], schedulesTotal: 0, nextBefore: null });
  });
});

describe('schedules (action: list) request', () => {
  it('sends the page and the persona to the API', async () => {
    const { client, requested } = connect(currentServer);
    await list(client, { persona: 'Bia', limit: 5 });
    expect(requested).toEqual([`?limit=5&personaId=${BIA}`]);
  });

  it('never sends paging parameters when the caller asks for every schedule', async () => {
    const { client, requested } = connect(currentServer);
    await client.listSchedules();
    expect(requested).toEqual(['']);
  });

  it('refuses a cursor an older server cannot place, instead of starting over', async () => {
    const response = await handleListSchedules(connect(serverBeforePaging).client, { before: 'gone' });
    expect(response.isError).toBe(true);
    expect(JSON.stringify(response.content)).toContain('call again without before');
  });

  it('still lists when the persona names cannot be read, and says so when a persona was asked for', async () => {
    const broken = () => {
      throw new Error('personas down');
    };
    expect((await list(connect(currentServer, broken).client)).schedules).toHaveLength(20);
    const response = await handleListSchedules(connect(currentServer, broken).client, { persona: 'Ana' });
    expect(response.isError).toBe(true);
    expect(JSON.stringify(response.content)).toContain('personas down');
  });

  it('names the known personas when the one asked for does not exist', async () => {
    const { client, requested } = connect(currentServer);
    const response = await handleListSchedules(client, { persona: 'Zoe' });
    expect(response.isError).toBe(true);
    expect(JSON.stringify(response.content)).toContain('Ana, Bia');
    expect(requested).toEqual([]);
  });
});

describe('list schedules limit: tool schema vs the shared contract', () => {
  it.each([
    { limit: 1, accepted: true },
    { limit: SCHEDULE_LIST_MAX_LIMIT, accepted: true },
    { limit: SCHEDULE_LIST_MAX_LIMIT + 1, accepted: false },
    { limit: 0, accepted: false },
    { limit: 1.5, accepted: false },
  ])('limit $limit: accepted on both sides is $accepted', ({ limit, accepted }) => {
    expect(ListSchedulesSchema.safeParse({ limit }).success).toBe(accepted);
    expect(parseListSchedulesQuery(new URLSearchParams({ limit: String(limit) })).ok).toBe(accepted);
  });

  it.each<{ params: Record<string, string>; error: string }>([
    { params: { before: 'x', limit: '5' }, error: 'before must be the nextBefore of the previous page.' },
    { params: { personaId: 'Ana', limit: '5' }, error: 'personaId must be a UUID.' },
    { params: { personaId: ANA }, error: `limit must be a whole number from 1 to ${SCHEDULE_LIST_MAX_LIMIT}.` },
  ])('says once what is wrong with $params', ({ params, error }) => {
    expect(parseListSchedulesQuery(new URLSearchParams(params))).toEqual({ ok: false, error });
  });

  it('a cursor survives the trip through the query string', () => {
    const params = new URLSearchParams({ limit: '20', before: scheduleCursor(row(7)) });
    expect(parseListSchedulesQuery(new URLSearchParams(params.toString()))).toEqual({
      ok: true,
      query: { limit: 20, before: { createdAt: row(7).created_at, id: row(7).id } },
    });
  });
});
