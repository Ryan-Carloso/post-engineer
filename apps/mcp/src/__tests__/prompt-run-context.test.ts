import { describe, expect, it, vi } from 'vitest';
import type { PostEngineerClient } from '../client.js';
import { handleGetPrompt } from '../tools-prompts.js';
import type { McpToolResponse } from '../tools-call.js';

const VERSION_ID = '44444444-4444-4444-8444-444444444444';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';

function textOf(response: McpToolResponse): string {
  const block = response.content[0];
  return block !== undefined && 'text' in block ? String(block.text) : '';
}

function fakeClient(overrides: Record<string, unknown> = {}): PostEngineerClient {
  const request = vi.fn(async (path: string) => {
    if (path === '/api/prompts/daily-news') {
      return {
        success: true,
        prompt: {
          slug: 'daily-news',
          title: 'Daily news',
          description: 'News.',
          source: 'own',
          visibility: 'public',
          verified: false,
          prompt: 'Write the news post.',
          body: 'Write the news post.',
          versionId: VERSION_ID,
          version: 1,
        },
      };
    }
    if (path === '/api/prompts') {
      return { success: true, prompts: [{ slug: 'daily-news', title: 'Daily news', description: 'News.', source: 'own', visibility: 'public', verified: false }] };
    }
    throw new Error(`unexpected ${path}`);
  });
  return {
    request,
    getHeaders: () => ({}),
    listPersonas: vi.fn(async () => ({ personas: [{ id: PERSONA_ID, name: 'Maria', niche: 'cooking' }] })),
    listSocialAccounts: vi.fn(async () => ({ accounts: [{ provider: 'youtube', channelId: 'UC1', channelName: 'Maria Cooks' }] })),
    ...overrides,
  } as unknown as PostEngineerClient;
}

describe('prompts get run context', () => {
  it('appends persona, account and topic as a Context for this run block', async () => {
    const result = await handleGetPrompt(fakeClient(), { slug: 'daily-news', persona: 'Maria', account: 'Maria Cooks', topic: 'sourdough basics' });
    expect(result.isError).toBeFalsy();
    expect(textOf(result)).toContain('Context for this run:');
    expect(textOf(result)).toContain(`- Persona: Maria (${PERSONA_ID}) — niche: cooking`);
    expect(textOf(result)).toContain('- Account: Maria Cooks (youtube, UC1)');
    expect(textOf(result)).toContain('- Topic: sourdough basics');
  });

  it('returns the refs candidates response verbatim on an ambiguous persona', async () => {
    const client = fakeClient({
      listPersonas: vi.fn(async () => ({
        personas: [
          { id: PERSONA_ID, name: 'Maria', niche: 'cooking' },
          { id: '22222222-2222-4222-8222-222222222222', name: 'Maria', niche: 'travel' },
        ],
      })),
    });
    const result = await handleGetPrompt(client, { slug: 'daily-news', persona: 'Maria' });
    expect(textOf(result)).toContain('"ambiguous": true');
    expect(textOf(result)).toContain('More than one persona matches');
    expect(textOf(result)).toContain('cooking');
    expect(textOf(result)).toContain('travel');
  });

  it('returns the existing refs error on an unknown persona', async () => {
    const result = await handleGetPrompt(fakeClient(), { slug: 'daily-news', persona: 'Nobody' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('No persona named "Nobody"');
  });

  it('returns the existing refs error on an unknown account', async () => {
    const result = await handleGetPrompt(fakeClient(), { slug: 'daily-news', account: 'ghost' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('No account matches "ghost"');
  });

  it('rejects an over-length topic and never truncates it', async () => {
    const topic = 'x'.repeat(501);
    const result = await handleGetPrompt(fakeClient(), { slug: 'daily-news', topic });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('topic must be at most 500 characters');
    expect(textOf(result)).not.toContain(topic);
  });
});
