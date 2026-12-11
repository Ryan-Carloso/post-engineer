import { describe, it, expect, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { getPost, getPostMetrics, getYouTubeRetentionCurve } from '../client-posts.js';
import {
  GetPostMetricsSchema,
  GetYouTubeRetentionCurveSchema,
  handleGetPost,
  handleGetPostMetrics,
  handleGetYouTubeRetentionCurve,
} from '../tools-posts.js';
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
    const result = await handleGetPost(fakeClient(request), { id: 'g-1' });
    expect(result.isError).toBeFalsy();
    expect(JSON.parse(textOf(result))).toEqual(SLOT_DETAIL);
  });

  it('handleGetPost maps failures to an error response', async () => {
    const request = vi.fn().mockRejectedValue(new Error('Post not found.'));
    const result = await handleGetPost(fakeClient(request), { id: 'missing' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Error getting post: Post not found.');
  });

  it('handleGetPostMetrics returns rows and truncated', async () => {
    const request = vi.fn().mockResolvedValue(METRICS_RESPONSE);
    const result = await handleGetPostMetrics(fakeClient(request), { window: '3d' });
    expect(JSON.parse(textOf(result))).toEqual(METRICS_RESPONSE);
  });

  it('handleGetPostMetrics maps failures to an error response', async () => {
    const request = vi.fn().mockRejectedValue(new Error('window must be 3d, 7d or 28d.'));
    const result = await handleGetPostMetrics(fakeClient(request), { window: '3d' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Error getting post metrics: window must be 3d, 7d or 28d.');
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
    expect(textOf(ok)).toContain('"ratio": 0.01');
    expect(textOf(ok)).toContain('"atSeconds": 21');
    expect(textOf(ok)).toContain('"phase": "middle"');
    const failed = await handleGetYouTubeRetentionCurve(fakeClient(vi.fn().mockRejectedValue(new Error('403 YOUTUBE_ANALYTICS_SCOPE_MISSING'))), { account: 'UC1', video: 'v1' });
    expect(failed.isError).toBe(true);
    expect(textOf(failed)).toContain('getting YouTube retention curve');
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

  it('get_youtube_retention_curve rejects a malformed video id before any request', async () => {
    const request = vi.fn();
    const result = await callTool('insights', { action: 'retention_curve', account: 'UC1', video: 'a;b' }, request);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('video must be a YouTube video id');
    expect(request).not.toHaveBeenCalled();
  });

  it('get_post_metrics rejects a bad persona before any request', async () => {
    const request = vi.fn();
    const result = await callTool('insights', { action: 'post_metrics', window: '7d', persona: 'nope' }, request);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('persona must be a uuid or ^@none');
    expect(request).not.toHaveBeenCalled();
  });
});
