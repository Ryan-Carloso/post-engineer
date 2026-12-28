import { describe, it, expect, vi } from 'vitest';
import { getPersonaSummary } from '../client-posts.js';
import { GetPersonaSummarySchema, handleGetPersonaSummary } from '../tools-posts.js';
import { parsePersonaSeriesQuery, personaSeriesSearchParams } from '../contracts/persona-series.js';
import type { PostEngineerClient } from '../client.js';
import type { McpToolResponse } from '../tools-call.js';

vi.mock('../analytics.js', () => ({
  mcpTelemetryHeaders: () => ({}),
  withTelemetryHeaders: (_headers: unknown, run: () => Promise<unknown>) => run(),
  withToolCall: (_tool: string, _action: string, run: () => Promise<unknown>) => run(),
  withTracking: (_toolName: string, handler: (args: unknown) => Promise<unknown>) => async (args: unknown) => handler(args),
}));

const HEADERS = { Authorization: 'Bearer test-token' };
const PERSONA = '0b7c2c55-4a3e-4c55-9d7e-1f2a3b4c5d6e';

const PERSONA_SERIES_RESPONSE = {
  success: true,
  period: '7d',
  days: ['2026-12-21', '2026-12-22'],
  networks: [
    { provider: 'youtube', views: [100, null], interactions: [10, 5], dataThrough: '2026-12-22' },
    { provider: 'instagram', views: [null, 40], interactions: [null, null], dataThrough: null },
  ],
  posts: [
    {
      postId: '11111111-2222-4333-8444-555555555555',
      provider: 'youtube',
      externalId: 'abc',
      publishedAt: '2026-12-21T10:00:00Z',
      title: 'A post',
      views: 100,
    },
  ],
  whop: {
    connected: true,
    days: ['2026-12-21', '2026-12-22'],
    sales: [2, 3],
    totalSales: 5,
    revenue: [{ currency: 'USD', gross: '50.00' }],
  },
};

function fakeClient(request: ReturnType<typeof vi.fn>, extra: Record<string, unknown> = {}): PostEngineerClient {
  return { request, getHeaders: vi.fn().mockReturnValue(HEADERS), ...extra } as unknown as PostEngineerClient;
}

function textOf(response: unknown): string {
  const content = (response as { content?: unknown }).content as McpToolResponse['content'];
  const block = content[0];
  if (!block || block.type !== 'text') throw new Error('expected a text content block');
  return block.text;
}

describe('getPersonaSummary', () => {
  it('requests the persona-series route with persona and period parameters', async () => {
    const request = vi.fn().mockResolvedValue(PERSONA_SERIES_RESPONSE);
    await getPersonaSummary(fakeClient(request), { personaId: PERSONA, period: '30d' });
    expect(request).toHaveBeenCalledWith(
      `/api/metrics/persona-series?persona=${PERSONA}&period=30d`,
      { method: 'GET', headers: HEADERS },
      'get persona summary',
    );
  });

  it('requests a custom range with from and to parameters', async () => {
    const request = vi.fn().mockResolvedValue({ ...PERSONA_SERIES_RESPONSE, period: 'custom' });
    await getPersonaSummary(fakeClient(request), { personaId: PERSONA, period: 'custom', from: '2026-12-01', to: '2026-12-15' });
    expect(request).toHaveBeenCalledWith(
      `/api/metrics/persona-series?persona=${PERSONA}&period=custom&from=2026-12-01&to=2026-12-15`,
      { method: 'GET', headers: HEADERS },
      'get persona summary',
    );
  });

  it('returns the parsed body', async () => {
    const request = vi.fn().mockResolvedValue(PERSONA_SERIES_RESPONSE);
    expect(await getPersonaSummary(fakeClient(request), { personaId: PERSONA, period: '7d' })).toEqual(PERSONA_SERIES_RESPONSE);
  });

  it('rejects a malformed 200 body', async () => {
    const request = vi.fn().mockResolvedValue({ success: true, period: '7d' });
    await expect(getPersonaSummary(fakeClient(request), { personaId: PERSONA, period: '7d' })).rejects.toThrow(
      'Malformed response from GET /api/metrics/persona-series',
    );
  });
});

describe('persona_summary tool schema agrees with the shared contract', () => {
  it('accepts a uuid persona with each period and rejects bad input', () => {
    for (const period of ['7d', '30d'] as const) {
      expect(GetPersonaSummarySchema.safeParse({ persona: PERSONA, period }).success).toBe(true);
      expect(parsePersonaSeriesQuery(personaSeriesSearchParams({ personaId: PERSONA, period })).ok).toBe(true);
    }
    expect(GetPersonaSummarySchema.safeParse({ persona: PERSONA }).success).toBe(true);
    expect(GetPersonaSummarySchema.safeParse({ persona: PERSONA, period: '24h' }).success).toBe(false);
    expect(GetPersonaSummarySchema.safeParse({ persona: PERSONA, period: '14d' }).success).toBe(false);
    expect(GetPersonaSummarySchema.safeParse({ period: '7d' }).success).toBe(false);
    expect(GetPersonaSummarySchema.safeParse({ persona: '' }).success).toBe(false);
    expect(GetPersonaSummarySchema.safeParse({ persona: 'a'.repeat(201) }).success).toBe(false);
  });

  it('accepts a custom range only with both from and to', () => {
    const custom = { persona: PERSONA, period: 'custom', from: '2026-12-01', to: '2026-12-15' } as const;
    expect(GetPersonaSummarySchema.safeParse(custom).success).toBe(true);
    expect(
      parsePersonaSeriesQuery(personaSeriesSearchParams({ personaId: PERSONA, period: 'custom', from: '2026-12-01', to: '2026-12-15' })).ok,
    ).toBe(true);
    expect(GetPersonaSummarySchema.safeParse({ persona: PERSONA, period: 'custom' }).success).toBe(false);
    expect(GetPersonaSummarySchema.safeParse({ persona: PERSONA, period: 'custom', from: '2026-12-01' }).success).toBe(false);
    expect(GetPersonaSummarySchema.safeParse({ persona: PERSONA, period: 'custom', to: '2026-12-15' }).success).toBe(false);
    expect(GetPersonaSummarySchema.safeParse({ persona: PERSONA, period: '7d', from: '2026-12-01', to: '2026-12-15' }).success).toBe(false);
    expect(GetPersonaSummarySchema.safeParse({ persona: PERSONA, from: '2026-12-01', to: '2026-12-15' }).success).toBe(false);
  });

  it('the contract rejects a missing persona and an unknown period', () => {
    expect(parsePersonaSeriesQuery(new URLSearchParams({ period: '7d' })).ok).toBe(false);
    expect(parsePersonaSeriesQuery(new URLSearchParams({ persona: PERSONA, period: '14d' })).ok).toBe(false);
  });
});

describe('handleGetPersonaSummary', () => {
  it('defaults the period to 7d and adds per-network and overall totals, ignoring null days', async () => {
    const request = vi.fn().mockResolvedValue(PERSONA_SERIES_RESPONSE);
    const result = await handleGetPersonaSummary(fakeClient(request), { persona: PERSONA });
    expect(request).toHaveBeenCalledWith(
      `/api/metrics/persona-series?persona=${PERSONA}&period=7d`,
      { method: 'GET', headers: HEADERS },
      'get persona summary',
    );
    const body = JSON.parse(textOf(result)) as Record<string, unknown>;
    expect(body).toMatchObject({
      success: true,
      period: '7d',
      days: PERSONA_SERIES_RESPONSE.days,
      networks: PERSONA_SERIES_RESPONSE.networks,
      posts: PERSONA_SERIES_RESPONSE.posts,
      whop: PERSONA_SERIES_RESPONSE.whop,
      networkTotals: [
        { provider: 'youtube', views: 100, interactions: 15 },
        { provider: 'instagram', views: 40, interactions: 0 },
      ],
      totals: { views: 140, interactions: 15, whopSales: 5 },
    });
  });

  it('resolves a persona name through the personas listing before requesting', async () => {
    const request = vi.fn().mockResolvedValue(PERSONA_SERIES_RESPONSE);
    const listPersonas = vi.fn().mockResolvedValue({ personas: [{ id: PERSONA, name: 'CheckTheFilings' }] });
    const result = await handleGetPersonaSummary(fakeClient(request, { listPersonas }), { persona: 'CheckTheFilings', period: '30d' });
    expect(result.isError).not.toBe(true);
    expect(request).toHaveBeenCalledWith(
      `/api/metrics/persona-series?persona=${PERSONA}&period=30d`,
      { method: 'GET', headers: HEADERS },
      'get persona summary',
    );
  });

  it('passes a custom range through as from and to parameters', async () => {
    const request = vi.fn().mockResolvedValue({ ...PERSONA_SERIES_RESPONSE, period: 'custom' });
    const result = await handleGetPersonaSummary(fakeClient(request), {
      persona: PERSONA,
      period: 'custom',
      from: '2026-12-01',
      to: '2026-12-15',
    });
    expect(result.isError).not.toBe(true);
    expect(request).toHaveBeenCalledWith(
      `/api/metrics/persona-series?persona=${PERSONA}&period=custom&from=2026-12-01&to=2026-12-15`,
      { method: 'GET', headers: HEADERS },
      'get persona summary',
    );
  });

  it('rejects a custom range without from and to without calling the API', async () => {
    const request = vi.fn();
    const result = await handleGetPersonaSummary(fakeClient(request), { persona: PERSONA, period: 'custom' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Error in insights · persona_summary:');
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects the retired 24h period without calling the API', async () => {
    const request = vi.fn();
    const result = await handleGetPersonaSummary(fakeClient(request), { persona: PERSONA, period: '24h' } as never);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Error in insights · persona_summary:');
    expect(textOf(result)).toContain('period');
    expect(request).not.toHaveBeenCalled();
  });

  it('maps failures to an error response naming the tool and action', async () => {
    const request = vi.fn().mockRejectedValue(new Error('Failed to load metrics.'));
    const result = await handleGetPersonaSummary(fakeClient(request), { persona: PERSONA });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Error in insights · persona_summary: Failed to load metrics.');
  });

  it('rejects an invalid period without calling the API', async () => {
    const request = vi.fn();
    const result = await handleGetPersonaSummary(fakeClient(request), { persona: PERSONA, period: '14d' } as never);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Error in insights · persona_summary:');
    expect(textOf(result)).toContain('period');
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects a missing persona without calling the API', async () => {
    const request = vi.fn();
    const result = await handleGetPersonaSummary(fakeClient(request), {} as never);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Error in insights · persona_summary:');
    expect(textOf(result)).toContain('persona');
    expect(request).not.toHaveBeenCalled();
  });
});
