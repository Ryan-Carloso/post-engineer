import { describe, expect, it, vi } from 'vitest';
import type { PostEngineerClient } from '../client.js';
import { getPromptComparison } from '../client-experiments.js';

function mockClient(payload: unknown): PostEngineerClient {
  return {
    request: vi.fn(async () => payload),
    getHeaders: () => ({ Authorization: 'Bearer <redacted>' }),
  } as unknown as PostEngineerClient;
}

const PROMPT = {
  versionId: '11111111-1111-4111-8111-111111111111',
  slug: 'calm-hook',
  title: 'Calm hook',
  version: 2,
  hash: null,
  source: 'user' as const,
  videos: 2,
  views: [100, 40],
  medianViews: 70,
  lift: 1.2,
  pValue: 0.5,
  label: 'insufficient' as const,
  direction: 'above' as const,
  publishFailures: { failed: 1, attempted: 1 },
};

function body(prompt: object): Record<string, unknown> {
  return {
    success: true,
    window: '7d',
    truncated: false,
    accounts: [{ provider: 'youtube', accountId: 'yt-1', videos: 2, baselineViews: 70, prompts: [prompt] }],
  };
}

describe('experiments client', () => {
  it('parses the view list and the publish-failure counts', async () => {
    const client = mockClient(body(PROMPT));
    const result = await getPromptComparison(client, '7d');
    expect(result.accounts[0]?.prompts[0]?.views).toEqual([100, 40]);
    expect(result.accounts[0]?.prompts[0]?.publishFailures).toEqual({ failed: 1, attempted: 1 });
    expect(client.request).toHaveBeenCalledWith(
      '/api/experiments?window=7d',
      { method: 'GET', headers: { Authorization: 'Bearer <redacted>' } },
      'compare prompts',
    );
  });

  it('forwards the persona filter with and without a window', async () => {
    const personaId = '11111111-2222-4333-8444-555555555555';
    const withWindow = mockClient(body(PROMPT));
    await getPromptComparison(withWindow, '28d', personaId);
    expect(withWindow.request).toHaveBeenCalledWith(
      `/api/experiments?window=28d&personaId=${personaId}`,
      { method: 'GET', headers: { Authorization: 'Bearer <redacted>' } },
      'compare prompts',
    );
    const withoutWindow = mockClient(body(PROMPT));
    await getPromptComparison(withoutWindow, undefined, personaId);
    expect(withoutWindow.request).toHaveBeenCalledWith(
      `/api/experiments?personaId=${personaId}`,
      { method: 'GET', headers: { Authorization: 'Bearer <redacted>' } },
      'compare prompts',
    );
  });

  it('rejects a comparison that omits the view list', async () => {
    const { views, ...prompt } = PROMPT;
    void views;
    const client = mockClient(body(prompt));
    await expect(getPromptComparison(client, undefined)).rejects.toThrow(
      'Malformed response from GET /api/experiments at accounts.0.prompts.0.views',
    );
  });

  it('rejects a comparison that omits the publish-failure counts', async () => {
    const { publishFailures, ...prompt } = PROMPT;
    void publishFailures;
    const client = mockClient(body(prompt));
    await expect(getPromptComparison(client, '28d')).rejects.toThrow(
      'Malformed response from GET /api/experiments at accounts.0.prompts.0.publishFailures',
    );
  });
});

describe('PromptComparisonSchema window', () => {
  it('accepts 3d, 7d and 28d and rejects the retired 24h', async () => {
    const { PromptComparisonSchema } = await import('../tools-experiments.js');
    for (const window of ['3d', '7d', '28d']) {
      expect(PromptComparisonSchema.safeParse({ window }).success).toBe(true);
    }
    expect(PromptComparisonSchema.safeParse({ window: '24h' }).success).toBe(false);
  });
});
