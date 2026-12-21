import { describe, it, expect, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { getPost, getPostMetrics, getYouTubeRetentionCurve } from '../client-posts.js';
import { GetPostMetricsSchema, GetYouTubeRetentionCurveSchema, handleGetPost, handleGetPostMetrics, handleListPosts, handleGetYouTubeRetentionCurve } from '../tools-posts.js';
import { createPostEngineerMcpServer } from '../index.js';
import type { PostEngineerClient } from '../client.js';
import type { McpToolResponse } from '../tools-call.js';

vi.mock('../analytics.js', () => ({
  mcpTelemetryHeaders: () => ({}),
  withTelemetryHeaders: (_headers: unknown, run: () => Promise<unknown>) => run(),
  withToolCall: (_tool: string, _action: string, run: () => Promise<unknown>) => run(),
  withTracking: (_toolName: string, handler: (args: unknown) => Promise<unknown>) => async (args: unknown) => {
    return handler(args);
  },
}));

const HEADERS = { Authorization: 'Bearer test-token' };
const PERSONA = '0b7c2c55-4a3e-4c55-9d7e-1f2a3b4c5d6e';

function fakeClient(request: ReturnType<typeof vi.fn>): PostEngineerClient {
  return {
    request,
    getHeaders: vi.fn().mockReturnValue(HEADERS),
  } as unknown as PostEngineerClient;
}

function textOf(response: unknown): string {
  const content = (response as { content?: unknown }).content as McpToolResponse['content'];
  const block = content[0];
  if (!block || block.type !== 'text') throw new Error('expected a text content block');
  return block.text;
}

const SLOT_DETAIL = {
  success: true,
  slot: {
    id: 'slot-1',
    scheduleId: 'sched-1',
    slotAt: '2026-11-07T00:00:00Z',
    status: 'published',
    title: 'Gym',
    error: null,
    publishedAt: '2026-11-07T00:01:00Z',
    publishLinks: [],
    userNotices: [],
    providerFailures: [],
    firstComment: null,
    commentWarnings: [],
    retry: null,
    postUrl: null,
  },
  schedule: {
    id: 'sched-1',
    personaId: null,
    providers: ['youtube'],
    youtubeAccountIds: ['UC-1'],
    instagramAccountIds: [],
    linkedinAccountIds: [],
    blueskyAccountIds: [],
    threadsAccountIds: [],
    facebookAccountIds: [],
    pinterestAccountIds: [],
    pinterestBoardId: null,
    threespeakAccountIds: [],
    rumbleAccountIds: [],
    fanvueAccountIds: [],
    telegramAccountIds: [],
    tumblrAccountIds: [],
    wordpressAccountIds: [], bloggerAccountIds: [],
    ghostAccountIds: [],

    wordpressAccountIds: [],

    bloggerAccountIds: [],

    mastodonAccountIds: [],
    
    
    timezone: 'UTC',
    publishMode: 'scheduled',
  },
  persona: null,
  script: null,
  metrics: [],
};

const METRICS_ROW = {
  postId: 'p-1',
  personaId: PERSONA,
  provider: 'youtube',
  accountId: 'UC-1',
  externalId: 'vid_1',
  publishedAt: '2026-11-12T10:00:00.000Z',
  views: 10,
  likes: 2,
  comments: 1,
  saves: 0,
  analyticsViews: 9,
  engagedViews: 5,
  stayedToWatchPct: 55.6,
  averageViewDurationSeconds: 12.5,
  averageViewPercentage: 41.2,
  contentType: 'video',
  analyticsStatus: 'ok',
  provisional: false,
  collectedAt: '2026-11-14T10:00:00.000Z',
  ageHours: 72.4,
};
const METRICS_RESPONSE = {
  success: true,
  rows: [METRICS_ROW],
  live: [
    {
      postId: 'p-1',
      personaId: PERSONA,
      provider: 'youtube',
      accountId: 'UC-1',
      externalId: 'vid_1',
      publishedAt: '2026-11-12T10:00:00.000Z',
      views: 30,
      likes: 3,
      comments: 1,
      saves: null,
      fetchedAt: '2026-11-14T10:00:00.000Z',
      viewsPerDay: 15,
    },
  ],
  truncated: false,
  coverage: [],
  coverageByNetwork: [],
  coverageTruncated: false,
  asOf: '2026-11-14T10:00:00.000Z',
};
const RETENTION_RESPONSE = {
  success: true,
  points: [{ ratio: 0.01, audienceWatchRatio: 0.5, relativeRetentionPerformance: 1.2 }],
  drop: { atRatio: 0.4, atSeconds: 21, fromWatch: 0.72, toWatch: 0.3, phase: 'middle' },
  startDate: '2026-11-01',
  endDate: '2026-11-14',
  provisional: false,
};

describe('getPost', () => {
  it('GETs /api/posts/[id] with the id percent-encoded', async () => {
    const request = vi.fn().mockResolvedValue(SLOT_DETAIL);
    await getPost(fakeClient(request), 'batch:s-1:slot:a/b');
    expect(request).toHaveBeenCalledWith(
      '/api/posts/batch%3As-1%3Aslot%3Aa%2Fb',
      { method: 'GET', headers: HEADERS },
      'get post',
    );
  });

  it('rejects a malformed 200 body', async () => {
    const request = vi.fn().mockResolvedValue({ success: true, slot: {} });
    await expect(getPost(fakeClient(request), 'slot-1')).rejects.toThrow('Malformed response from GET /api/posts/:id');
  });
});

describe('getPostMetrics', () => {
  it('sends only the window when no filter is set', async () => {
    const request = vi.fn().mockResolvedValue(METRICS_RESPONSE);
    await getPostMetrics(fakeClient(request), { window: '7d' });
    expect(request).toHaveBeenCalledWith(
      '/api/metrics?window=7d',
      { method: 'GET', headers: HEADERS },
      'get post metrics',
    );
  });

  it('rejects a malformed 200 body', async () => {
    const request = vi.fn().mockResolvedValue({ success: true, rows: [], truncated: false });
    await expect(getPostMetrics(fakeClient(request), { window: '7d' })).rejects.toThrow(
      'Malformed response from GET /api/metrics',
    );
  });
});

describe('GetPostMetricsSchema', () => {
  it('requires a window of 3d, 7d or 28d and rejects the retired 24h', () => {
    expect(GetPostMetricsSchema.safeParse({}).success).toBe(false);
    expect(GetPostMetricsSchema.safeParse({ window: '30d' }).success).toBe(false);
    expect(GetPostMetricsSchema.safeParse({ window: '24h' }).success).toBe(false);
    for (const window of ['3d', '7d', '28d']) {
      expect(GetPostMetricsSchema.safeParse({ window }).success).toBe(true);
    }
  });

  it('accepts a uuid or the none sentinel as persona, nothing else', () => {
    expect(GetPostMetricsSchema.safeParse({ window: '7d', persona: PERSONA }).success).toBe(true);
    expect(GetPostMetricsSchema.safeParse({ window: '7d', persona: '^@none' }).success).toBe(true);
    expect(GetPostMetricsSchema.safeParse({ window: '7d', persona: 'not-a-uuid' }).success).toBe(false);
  });

  it('rejects an unknown provider', () => {
    expect(GetPostMetricsSchema.safeParse({ window: '7d', provider: 'tiktok' }).success).toBe(false);
    expect(GetPostMetricsSchema.safeParse({ window: '7d', provider: 'bluesky' }).success).toBe(true);
  });

  it('rejects empty and over-length filters like the route does', () => {
    expect(GetPostMetricsSchema.safeParse({ window: '7d', account: '' }).success).toBe(false);
    expect(GetPostMetricsSchema.safeParse({ window: '7d', account: 'a'.repeat(201) }).success).toBe(false);
    expect(GetPostMetricsSchema.safeParse({ window: '7d', account: 'a'.repeat(200) }).success).toBe(true);
  });
});

describe('get_post / get_post_metrics handlers', () => {
  it('handleGetPost returns the unified detail', async () => {
    const request = vi.fn().mockResolvedValue(SLOT_DETAIL);
    const result = await handleGetPost(fakeClient(request), { postId: 'g-1' });
    expect(result.isError).toBeFalsy();
    const detail = JSON.parse(textOf(result));
    expect(detail.post.postId).toBe(SLOT_DETAIL.slot.id);
    expect(detail.post).not.toHaveProperty('id');
    expect(detail.schedule.scheduleId).toBe(SLOT_DETAIL.schedule.id);
  });

  it('handleGetPost maps failures to an error response', async () => {
    const request = vi.fn().mockRejectedValue(new Error('Post not found.'));
    const result = await handleGetPost(fakeClient(request), { postId: 'missing' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Error in posts · get: Post not found.');
  });

  it('handleGetPostMetrics returns rows and truncated', async () => {
    const request = vi.fn().mockResolvedValue(METRICS_RESPONSE);
    const result = await handleGetPostMetrics(fakeClient(request), { window: '3d' });
    expect(JSON.parse(textOf(result))).toEqual({
      ...METRICS_RESPONSE,
      rows: METRICS_RESPONSE.rows,
      live: METRICS_RESPONSE.live,
      rowsTotal: METRICS_RESPONSE.rows.length,
      coverageTotal: METRICS_RESPONSE.coverage.length,
    });
  });

  it('handleGetPostMetrics maps failures to an error response', async () => {
    const request = vi.fn().mockRejectedValue(new Error('window must be 3d, 7d or 28d.'));
    const result = await handleGetPostMetrics(fakeClient(request), { window: '3d' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Error in insights · post_metrics: window must be 3d, 7d or 28d.');
  });
});

describe('get_youtube_retention_curve', () => {
  it('validates account and video like the route', () => {
    expect(GetYouTubeRetentionCurveSchema.safeParse({ account: 'UC1', video: 'abc-_9' }).success).toBe(true);
    expect(GetYouTubeRetentionCurveSchema.safeParse({ account: '', video: 'abc' }).success).toBe(false);
    expect(GetYouTubeRetentionCurveSchema.safeParse({ account: 'UC1', video: 'a'.repeat(65) }).success).toBe(false);
    expect(GetYouTubeRetentionCurveSchema.safeParse({ account: 'UC1' }).success).toBe(false);
  });

  it('getYouTubeRetentionCurve sends account and video encoded', async () => {
    const request = vi.fn().mockResolvedValue(RETENTION_RESPONSE);
    await getYouTubeRetentionCurve(fakeClient(request), { account: 'UC&1', video: 'v1' });
    expect(request).toHaveBeenCalledWith(
      '/api/metrics/retention-curve?account=UC%261&video=v1',
      { method: 'GET', headers: HEADERS },
      'get YouTube retention curve',
    );
  });

  it('rejects a malformed 200 body', async () => {
    const request = vi.fn().mockResolvedValue({ success: true, points: [] });
    await expect(getYouTubeRetentionCurve(fakeClient(request), { account: 'UC1', video: 'v1' })).rejects.toThrow(
      'Malformed response from GET /api/metrics/retention-curve',
    );
  });

  it('rejects a 200 body without the drop field and accepts a null drop', async () => {
    const { drop: _drop, ...withoutDrop } = RETENTION_RESPONSE;
    await expect(
      getYouTubeRetentionCurve(fakeClient(vi.fn().mockResolvedValue(withoutDrop)), { account: 'UC1', video: 'v1' }),
    ).rejects.toThrow('Malformed response from GET /api/metrics/retention-curve');
    await expect(
      getYouTubeRetentionCurve(fakeClient(vi.fn().mockResolvedValue({ ...RETENTION_RESPONSE, drop: null })), { account: 'UC1', video: 'v1' }),
    ).resolves.toMatchObject({ drop: null });
  });

  it('handleGetYouTubeRetentionCurve returns the points and maps failures to an error response', async () => {
    const ok = await handleGetYouTubeRetentionCurve(fakeClient(vi.fn().mockResolvedValue(RETENTION_RESPONSE)), { account: 'UC1', video: 'v1' });
    expect(ok.isError).toBeFalsy();
    expect(textOf(ok)).toContain('"ratio":0.01');
    expect(textOf(ok)).toContain('"atSeconds":21');
    expect(textOf(ok)).toContain('"phase":"middle"');
    const failed = await handleGetYouTubeRetentionCurve(fakeClient(vi.fn().mockRejectedValue(new Error('403 YOUTUBE_ANALYTICS_SCOPE_MISSING'))), { account: 'UC1', video: 'v1' });
    expect(failed.isError).toBe(true);
    expect(textOf(failed)).toContain('Error in insights · retention_curve:');
  });
});

describe('registered posts and insights tools', () => {
  async function callTool(name: string, args: Record<string, unknown>, request: ReturnType<typeof vi.fn>) {
    const server = createPostEngineerMcpServer(fakeClient(request));
    request.mockClear();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      return await client.callTool({ name, arguments: args });
    } finally {
      await client.close();
    }
  }

  it('get_post calls GET /api/posts/[id] through the server', async () => {
    const request = vi.fn().mockResolvedValue(SLOT_DETAIL);
    const result = await callTool('posts', { action: 'get', id: 'slot-1' }, request);
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    expect(request).toHaveBeenCalledWith('/api/posts/slot-1', { method: 'GET', headers: HEADERS }, 'get post');
  });

  it('get_post_metrics calls GET /api/metrics through the server', async () => {
    const request = vi.fn().mockResolvedValue(METRICS_RESPONSE);
    const result = await callTool('insights', { action: 'post_metrics', window: '7d', provider: 'linkedin' }, request);
    expect(result.isError).toBeFalsy();
    expect(request).toHaveBeenCalledWith(
      '/api/metrics?window=7d&provider=linkedin',
      { method: 'GET', headers: HEADERS },
      'get post metrics',
    );
  });

  it('get_youtube_retention_curve calls GET /api/metrics/retention-curve through the server', async () => {
    const request = vi.fn().mockResolvedValue(RETENTION_RESPONSE);
    const result = await callTool('insights', { action: 'retention_curve', account: 'UC own', video: 'vid_1' }, request);
    expect(result.isError).toBeFalsy();
    expect(request).toHaveBeenCalledWith(
      '/api/metrics/retention-curve?account=UC+own&video=vid_1',
      { method: 'GET', headers: HEADERS },
      'get YouTube retention curve',
    );
  });

  it('publish_failures calls GET /api/metrics/publish-failures through the server', async () => {
    const request = vi.fn().mockResolvedValue({
      success: true,
      period: '7d',
      bars: [{ provider: 'youtube', category: 'auth', count: 2, cumulativePct: 1 }],
      total: 2,
      truncated: false,
    });
    const result = await callTool('insights', { action: 'publish_failures', period: '7d', provider: 'youtube' }, request);
    expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
    expect(request).toHaveBeenCalledWith(
      '/api/metrics/publish-failures?period=7d&provider=youtube',
      { method: 'GET', headers: HEADERS },
      'get publish failures',
    );
  });

  it('publish_failures rejects a field of another action before any request', async () => {
    const request = vi.fn();
    const result = await callTool('insights', { action: 'publish_failures', period: '7d', window: '7d' }, request);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('"window" is not a field of publish_failures; it belongs to post_metrics');
    expect(request).not.toHaveBeenCalled();
  });

  it('get_youtube_retention_curve rejects a malformed video id before any request', async () => {
    const request = vi.fn();
    const result = await callTool('insights', { action: 'retention_curve', account: 'UC1', video: 'a;b' }, request);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('video must be a YouTube video id');
    expect(request).not.toHaveBeenCalled();
  });

  it('get_post_metrics rejects a persona that matches nothing before the metrics request', async () => {
    const request = vi.fn();
    const client = { ...fakeClient(request), listPersonas: vi.fn().mockResolvedValue({ personas: [{ id: PERSONA, name: 'Maria' }] }) } as unknown as PostEngineerClient;
    const server = createPostEngineerMcpServer(client);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcp = new Client({ name: 'test-client', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), mcp.connect(clientTransport)]);
    try {
      const result = await mcp.callTool({ name: 'insights', arguments: { action: 'post_metrics', window: '7d', persona: 'nope' } });
      expect(result.isError).toBe(true);
      expect(((result.content as Array<{ text: string }>)[0]!).text).toContain('No persona named "nope"');
    } finally {
      await mcp.close();
    }
    expect(request.mock.calls.map((call) => String(call[0])).some((url) => url.startsWith('/api/metrics'))).toBe(false);
  });

  it('get_post_metrics resolves a persona name to its id and keeps the none sentinel and a uuid as they are', async () => {
    const request = vi.fn().mockResolvedValue(METRICS_RESPONSE);
    const client = { ...fakeClient(request), listPersonas: vi.fn().mockResolvedValue({ personas: [{ id: PERSONA, name: 'Maria' }] }) } as unknown as PostEngineerClient;
    const byName = await handleGetPostMetrics(client, { window: '7d', persona: 'Maria' });
    expect(byName.isError).toBeFalsy();
    const calls = request.mock.calls.map((call) => call[0]);
    expect(calls.some((url: string) => url === `/api/metrics?window=7d&persona=${PERSONA}`)).toBe(true);
    const sentinel = await handleGetPostMetrics(fakeClient(request), { window: '7d', persona: '^@none' });
    expect(sentinel.isError).toBeFalsy();
    const uuid = await handleGetPostMetrics(fakeClient(request), { window: '7d', persona: PERSONA });
    expect(uuid.isError).toBeFalsy();
  });

  it('get_post_metrics keeps one post and no more rows than asked for, and says how many matched', async () => {
    const wanted = '22222222-3333-4444-8555-666666666666';
    const other = { ...METRICS_ROW, postId: wanted };
    const response = { ...METRICS_RESPONSE, rows: [METRICS_ROW, other, { ...METRICS_ROW, postId: 'p-3' }] };
    const request = vi.fn().mockResolvedValue(response);
    const one = JSON.parse(textOf(await handleGetPostMetrics(fakeClient(request), { window: '3d', postId: wanted })));
    expect(one.rows.map((row: { postId: string }) => row.postId)).toEqual([wanted]);
    expect(one.rowsTotal).toBe(1);
    expect(one.coverageTotal).toBe(0);
    const limited = JSON.parse(textOf(await handleGetPostMetrics(fakeClient(request), { window: '3d', limit: 2 })));
    expect(limited.rows).toHaveLength(2);
    expect(limited.rowsTotal).toBe(3);
  });
});

describe('insights postId reaches the metrics API, so the cap cannot hide the post', () => {
  const POST = '22222222-3333-4444-8555-666666666666';

  it('post_metrics sends the post filter to the API instead of filtering after the cap', async () => {
    const request = vi.fn().mockResolvedValue({ ...METRICS_RESPONSE, rows: [{ ...METRICS_ROW, postId: POST }] });
    const result = await handleGetPostMetrics(fakeClient(request), { window: '3d', postId: POST });
    expect(result.isError).toBeFalsy();
    expect(request.mock.calls.map((call) => String(call[0]))).toContain(`/api/metrics?window=3d&post=${POST}`);
  });

  it('retention_curve looks the post up through the post filter', async () => {
    const request = vi.fn(async (path: string) =>
      String(path).startsWith('/api/metrics/retention-curve')
        ? RETENTION_RESPONSE
        : { ...METRICS_RESPONSE, rows: [{ ...METRICS_ROW, postId: POST }], live: [] },
    );
    const result = await handleGetYouTubeRetentionCurve(fakeClient(request), { postId: POST });
    expect(result.isError).toBeFalsy();
    expect(request.mock.calls.map(([path]) => String(path))).toContain(`/api/metrics?window=28d&post=${POST}`);
  });

  it('post_metrics matches the lowercase rows when the postId is uppercase', async () => {
    const post = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const request = vi.fn().mockResolvedValue({ ...METRICS_RESPONSE, rows: [{ ...METRICS_ROW, postId: post }] });
    const result = await handleGetPostMetrics(fakeClient(request), { window: '3d', postId: post.toUpperCase() });
    expect(result.isError).toBeFalsy();
    const parsed = JSON.parse(textOf(result));
    expect(parsed.rows.map((row: { postId: string }) => row.postId)).toEqual([post]);
    expect(parsed.rowsTotal).toBe(1);
  });

  it('retention_curve finds the youtube row when the postId is uppercase', async () => {
    const post = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const request = vi.fn(async (path: string) =>
      String(path).startsWith('/api/metrics/retention-curve')
        ? RETENTION_RESPONSE
        : { ...METRICS_RESPONSE, rows: [{ ...METRICS_ROW, postId: post }], live: [] },
    );
    const result = await handleGetYouTubeRetentionCurve(fakeClient(request), { postId: post.toUpperCase() });
    expect(result.isError).toBeFalsy();
  });
});

describe('posts (action: list) names the persona and filters by it', () => {
  const row = (id: string, scheduleId: string, status = 'pending') => ({
    id,
    slot_at: '2026-12-20T10:00:00.000Z',
    schedule_id: scheduleId,
    status,
    pipeline_status: null,
    title: 't',
    description: null,
    error: null,
    published_at: null,
    postUrl: null,
    media: null,
    userNotices: [],
    providerFailures: [],
  });

  function listClient(): PostEngineerClient {
    return {
      listPosts: vi.fn(async (_limit: number, personaId?: string) => ({
        success: true,
        upcoming: personaId === undefined || personaId === 'per-1' ? [row('slot-1', 'sch-1', 'publishing')] : [],
        recent: personaId === undefined || personaId === 'per-2' ? [row('slot-2', 'sch-2')] : [],
        hasAnyPost: personaId !== 'per-3',
      })),
      listSchedules: vi.fn().mockResolvedValue({
        success: true,
        schedules: [
          { id: 'sch-1', persona_id: 'per-1' },
          { id: 'sch-2', persona_id: 'per-2' },
        ],
      }),
      listPersonas: vi.fn().mockResolvedValue({
        authenticated: true,
        personas: [
          { id: 'per-1', name: 'Ana' },
          { id: 'per-2', name: 'Bia' },
          { id: 'per-3', name: 'Cleo' },
        ],
      }),
      getHeaders: vi.fn().mockReturnValue(HEADERS),
    } as unknown as PostEngineerClient;
  }

  it('puts the persona on every row, so the answer explains itself', async () => {
    const listed = JSON.parse(textOf(await handleListPosts(listClient(), { action: 'list' })));
    expect(listed.upcoming[0]).toMatchObject({ postId: 'slot-1', scheduleId: 'sch-1', persona: 'Ana', personaId: 'per-1' });
    expect(listed.recent[0]).toMatchObject({ postId: 'slot-2', persona: 'Bia', personaId: 'per-2' });
  });

  it('keeps only that persona when the filter is given by name, ignoring case', async () => {
    const listed = JSON.parse(textOf(await handleListPosts(listClient(), { action: 'list', persona: 'ana' })));
    expect(listed.upcoming).toHaveLength(1);
    expect(listed.recent).toHaveLength(0);
    expect(listed).toMatchObject({ persona: 'Ana', personaId: 'per-1', rowsTotal: 1, hasAnyPost: true });
  });

  it('accepts the persona id too', async () => {
    const listed = JSON.parse(textOf(await handleListPosts(listClient(), { action: 'list', persona: 'per-2' })));
    expect(listed.upcoming).toHaveLength(0);
    expect(listed.recent).toHaveLength(1);
    expect(listed).toMatchObject({ hasAnyPost: true });
  });

  it('returns an empty list for a persona that exists but has no schedules', async () => {
    const listed = JSON.parse(textOf(await handleListPosts(listClient(), { action: 'list', persona: 'Cleo' })));
    expect(listed.upcoming).toEqual([]);
    expect(listed.recent).toEqual([]);
    expect(listed).toMatchObject({
      persona: 'Cleo', personaId: 'per-3', rowsTotal: 0, upcomingTotal: 0, recentTotal: 0,
      hasAnyPost: false,
    });
  });

  it('recomputes the totals after filtering by persona', async () => {
    const listed = JSON.parse(textOf(await handleListPosts(listClient(), { action: 'list', persona: 'Ana' })));
    expect(listed).toMatchObject({ upcomingTotal: 1, recentTotal: 0, rowsTotal: 1 });
  });

  it('sends the persona to the API and keeps its uncapped existence flag, so the page cap cannot hide posts', async () => {
    const client = listClient();
    const listPosts = vi.fn().mockResolvedValue({
      success: true,
      upcoming: [row('slot-1', 'sch-1', 'publishing')],
      recent: [],
      hasAnyPost: true,
    });
    (client as unknown as { listPosts: unknown }).listPosts = listPosts;
    const listed = JSON.parse(textOf(await handleListPosts(client, { action: 'list', persona: 'Ana' })));
    expect(listPosts).toHaveBeenCalledWith(20, 'per-1');
    expect(listed).toMatchObject({ persona: 'Ana', personaId: 'per-1', hasAnyPost: true });
  });

  it('fails with the names it knows when the persona does not exist', async () => {
    const result = await handleListPosts(listClient(), { action: 'list', persona: 'Zoe' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('unknown persona "Zoe"');
    expect(textOf(result)).toContain('Ana, Bia, Cleo');
  });
});

describe('insights account filter resolves the record id to the id metrics store', () => {
  const accountClient = (request: ReturnType<typeof vi.fn>) =>
    ({
      request,
      getHeaders: vi.fn().mockReturnValue(HEADERS),
      listSocialAccounts: vi.fn().mockResolvedValue({
        authenticated: true,
        accounts: [
          { provider: 'youtube', recordId: 'rec-1', accountId: 'rec-1', channelId: 'UC-1', channelName: 'Chan' },
        ],
      }),
    }) as unknown as PostEngineerClient;

  it('post_metrics sends the channel id when given the accountId from accounts (action: list)', async () => {
    const request = vi.fn().mockResolvedValue(METRICS_RESPONSE);
    const result = await handleGetPostMetrics(accountClient(request), { window: '3d', account: 'rec-1' });
    expect(result.isError).toBeFalsy();
    expect(request.mock.calls.map((call) => String(call[0]))).toContain('/api/metrics?window=3d&account=UC-1');
  });

  it('fails instead of silently returning empty metrics for an unknown account', async () => {
    const request = vi.fn().mockResolvedValue(METRICS_RESPONSE);
    const result = await handleGetPostMetrics(accountClient(request), { window: '3d', account: 'rec-unknown' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('No account matches "rec-unknown"');
    expect(request).not.toHaveBeenCalled();
  });
});

describe('insights (action: retention_curve) resolves the post from its postId', () => {
  const YOUTUBE_ROW = { ...METRICS_ROW, postId: 'slot-1' };

  const metricsWith = (rows: unknown[]) => ({ ...METRICS_RESPONSE, rows, live: [] });

  const clientFor = (rows: unknown[]) =>
    fakeClient(
      vi.fn(async (path: string) =>
        String(path).startsWith('/api/metrics/retention-curve') ? RETENTION_RESPONSE : metricsWith(rows),
      ),
    );

  it('reads account and video from the metrics row, so the caller sends one field', async () => {
    const request = vi.fn(async (path: string) =>
      String(path).startsWith('/api/metrics/retention-curve') ? RETENTION_RESPONSE : metricsWith([YOUTUBE_ROW]),
    );
    const result = await handleGetYouTubeRetentionCurve(fakeClient(request), { postId: 'slot-1' });
    expect(result.isError).toBeFalsy();
    const curve = request.mock.calls.map(([path]) => String(path)).find((path) => path.startsWith('/api/metrics/retention-curve'));
    expect(curve).toContain('account=UC-1');
    expect(curve).toContain('video=vid_1');
  });

  it('names the fix when the post has no YouTube metrics row', async () => {
    const result = await handleGetYouTubeRetentionCurve(clientFor([]), { postId: 'slot-1' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('no YouTube metrics row for postId "slot-1"');
    expect(textOf(result)).toContain('pass account and video instead');
    expect(textOf(result)).toContain('externalId of that youtube row');
  });

  it('takes postId, or account and video, and refuses a half pair', () => {
    expect(GetYouTubeRetentionCurveSchema.safeParse({}).success).toBe(false);
    expect(GetYouTubeRetentionCurveSchema.safeParse({ postId: '22222222-3333-4444-8555-666666666666' }).success).toBe(true);
    expect(GetYouTubeRetentionCurveSchema.safeParse({ account: 'UC1', video: 'abc-_9' }).success).toBe(true);
    expect(GetYouTubeRetentionCurveSchema.safeParse({ account: 'UC1' }).success).toBe(false);
  });
});
