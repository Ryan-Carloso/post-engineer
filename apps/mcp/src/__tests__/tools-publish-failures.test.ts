import { describe, it, expect, vi } from 'vitest';
import { getPublishFailures } from '../client-posts.js';
import { GetPublishFailuresSchema, handleGetPublishFailures } from '../tools-posts.js';
import { parsePublishFailuresQuery, publishFailuresSearchParams, type FailurePeriod } from '../contracts/metrics.js';
import type { SocialProvider } from '../contracts/providers.js';
import { METRICS_NONE } from '../limits.js';
import type { PostEngineerClient } from '../client.js';
import type { McpToolResponse } from '../tools-call.js';

vi.mock('../analytics.js', () => ({
  mcpTelemetryHeaders: () => ({}),
  withTelemetryHeaders: (_headers: unknown, run: () => Promise<unknown>) => run(),
  withToolCall: (_tool: string, _action: string, run: () => Promise<unknown>) => run(),
  withTracking: (_toolName: string, handler: (args: unknown) => Promise<unknown>) => async (args: unknown) => handler(args),
}));

const HEADERS = { Authorization: 'Bearer [REDACTED]' };
const PERSONA = '0b7c2c55-4a3e-4c55-9d7e-1f2a3b4c5d6e';

const PUBLISH_FAILURES_RESPONSE = {
  success: true,
  period: '28d',
  bars: [
    { provider: 'youtube', category: 'auth', count: 3, cumulativePct: 0.5 },
    { provider: null, category: 'other', count: 3, cumulativePct: 1 },
  ],
  total: 6,
  truncated: false,
};

function fakeClient(request: ReturnType<typeof vi.fn>): PostEngineerClient {
  return { request, getHeaders: vi.fn().mockReturnValue(HEADERS) } as unknown as PostEngineerClient;
}

function textOf(response: unknown): string {
  const content = (response as { content?: unknown }).content as McpToolResponse['content'];
  const block = content[0];
  if (!block || block.type !== 'text') throw new Error('expected a text content block');
  return block.text;
}

describe('getPublishFailures', () => {
  it('sends the default 28d period and no filters when no filter is set', async () => {
    const request = vi.fn().mockResolvedValue(PUBLISH_FAILURES_RESPONSE);
    await getPublishFailures(fakeClient(request), {});
    expect(request).toHaveBeenCalledWith(
      '/api/metrics/publish-failures?period=28d',
      { method: 'GET', headers: HEADERS },
      'get publish failures',
    );
  });

  it('sends every filter under the route parameter names', async () => {
    const request = vi.fn().mockResolvedValue(PUBLISH_FAILURES_RESPONSE);
    await getPublishFailures(fakeClient(request), { period: '7d', persona: PERSONA, account: 'UC &1', provider: 'youtube' });
    const url = new URL((request.mock.calls[0] as [string])[0], 'https://api.test');
    expect(url.pathname).toBe('/api/metrics/publish-failures');
    expect([...url.searchParams.entries()]).toEqual([
      ['period', '7d'],
      ['persona', PERSONA],
      ['account', 'UC &1'],
      ['provider', 'youtube'],
    ]);
  });

  it('returns the parsed body', async () => {
    const request = vi.fn().mockResolvedValue(PUBLISH_FAILURES_RESPONSE);
    expect(await getPublishFailures(fakeClient(request), {})).toEqual(PUBLISH_FAILURES_RESPONSE);
  });

  it('rejects a malformed 200 body', async () => {
    const request = vi.fn().mockResolvedValue({ success: true, bars: [] });
    await expect(getPublishFailures(fakeClient(request), {})).rejects.toThrow(
      'Malformed response from GET /api/metrics/publish-failures',
    );
  });

  it('rejects a bar whose category is not a known kind', async () => {
    const request = vi.fn().mockResolvedValue({
      ...PUBLISH_FAILURES_RESPONSE,
      bars: [{ provider: 'youtube', category: 'guess', count: 1, cumulativePct: 1 }],
    });
    await expect(getPublishFailures(fakeClient(request), {})).rejects.toThrow(
      'Malformed response from GET /api/metrics/publish-failures',
    );
  });
});

type FilterCase = { args: Record<string, string>; accept: boolean };

const FILTER_CASES: FilterCase[] = [
  { args: {}, accept: true },
  { args: { period: '7d' }, accept: true },
  { args: { period: '28d', persona: PERSONA, account: 'UC-1', provider: 'youtube' }, accept: true },
  { args: { persona: METRICS_NONE }, accept: true },
  { args: { period: '3d' }, accept: false },
  { args: { persona: 'not-a-uuid' }, accept: false },
  { args: { provider: 'tiktok' }, accept: false },
  { args: { account: '' }, accept: false },
  { args: { account: 'a'.repeat(201) }, accept: false },
];

describe('publish_failures tool schema agrees with the shared contract', () => {
  it.each(FILTER_CASES)('tool and contract agree on $args', ({ args, accept }) => {
    const params = publishFailuresSearchParams({
      period: (args.period ?? '28d') as FailurePeriod,
      personaId: args.persona ?? null,
      accountId: args.account ?? null,
      provider: (args.provider ?? null) as SocialProvider | null,
    });
    expect(GetPublishFailuresSchema.safeParse(args).success).toBe(accept);
    expect(parsePublishFailuresQuery(params).ok).toBe(accept);
  });

  it('the contract rejects a window that the tool does not offer', () => {
    expect(parsePublishFailuresQuery(new URLSearchParams({ window: '7d' }))).toEqual({ ok: false, error: 'Unknown parameter: window.', field: 'window' });
    expect(parsePublishFailuresQuery(new URLSearchParams({ period: '3d' }))).toEqual({ ok: false, error: 'period must be 7d or 28d.', field: 'period' });
    expect(parsePublishFailuresQuery(new URLSearchParams({ provider: 'tiktok' }))).toEqual({ ok: false, error: 'Unknown provider.', field: 'provider' });
    expect(GetPublishFailuresSchema.shape).not.toHaveProperty('window');
    expect(GetPublishFailuresSchema.shape).not.toHaveProperty('postId');
  });

  it('parses a filtered query into the typed query and defaults the period to 28d', () => {
    expect(parsePublishFailuresQuery(new URLSearchParams({ period: '7d', persona: PERSONA, account: 'a', provider: 'youtube' }))).toEqual({
      ok: true,
      query: { period: '7d', personaId: PERSONA, accountId: 'a', provider: 'youtube' },
    });
    expect(parsePublishFailuresQuery(new URLSearchParams())).toEqual({
      ok: true,
      query: { period: '28d', personaId: null, accountId: null, provider: null },
    });
  });
});

describe('handleGetPublishFailures', () => {
  it('returns the bars, period and total', async () => {
    const request = vi.fn().mockResolvedValue(PUBLISH_FAILURES_RESPONSE);
    const result = await handleGetPublishFailures(fakeClient(request), {});
    expect(JSON.parse(textOf(result))).toEqual(PUBLISH_FAILURES_RESPONSE);
  });

  it('rejects an invalid period before any request', async () => {
    const request = vi.fn();
    const result = await handleGetPublishFailures(fakeClient(request), { period: '3d' } as never);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('period');
    expect(request).not.toHaveBeenCalled();
  });

  it('maps failures to an error response', async () => {
    const request = vi.fn().mockRejectedValue(new Error('Failed to load metrics.'));
    const result = await handleGetPublishFailures(fakeClient(request), {});
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Error in insights · publish_failures: Failed to load metrics.');
  });
});
