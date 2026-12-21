import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import { PostEngineerClient } from '../client.js';
import { listPersonaPersonalityVersions, proposePersonaPersonalityChange, setPersonaPersonality } from '../client-persona-personality.js';

const MARIA = '11111111-1111-4111-8111-111111111111';
const TEST_ID = '33333333-3333-4333-8333-333333333333';
const BASE = 'https://api.example.test';
const PROPOSAL = {
  id: '44444444-4444-4444-8444-444444444444',
  personaId: MARIA,
  experimentId: TEST_ID,
  layer: 'style',
  status: 'applied',
  reason: `A/B test ${TEST_ID}: "Question" won (clear)`,
  decidedBy: 'auto',
  appliedVersion: 3,
  createdAt: '2026-12-11T00:00:00Z',
  decidedAt: '2026-12-11T00:00:00Z',
  fields: [{ field: 'tone', layer: 'style', before: 'Warm', after: 'Curious' }],
  test: { id: TEST_ID, hypothesis: 'Questions win', label: 'clear', winner: 'Question', pairs: 10, postsA: 10, postsB: 10, difference: 6.5 },
};
const MARKDOWN = '# Personality\n\n## Tone\n\nCurious\n';
const VERSIONS = {
  success: true,
  versions: [
    { version: 3, author: 'agent', reason: PROPOSAL.reason, evidencePostIds: ['p1'], restoredFrom: null, createdAt: '2026-12-11T00:00:00Z', markdown: MARKDOWN },
  ],
  nextBefore: 3,
};

interface Seen {
  method: string;
  path: string;
  body: unknown;
}

function setup(routes: Record<string, unknown>, kind: 'stdio' | 'http' = 'stdio') {
  const seen: Seen[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const parsed = new URL(url);
      const method = init.method ?? 'GET';
      seen.push({ method, path: `${parsed.pathname}${parsed.search}`, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
      return Response.json(routes[`${method} ${parsed.pathname}`] ?? { success: true });
    }),
  );
  const api = new PostEngineerClient({ apiKey: 'pe_test', baseUrl: BASE });
  return {
    seen,
    api,
    async call(name: string, args: Record<string, unknown>) {
      const server = createPostEngineerMcpServer(api, kind);
      const [a, b] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 't', version: '0.0.0' });
      await Promise.all([server.connect(b), client.connect(a)]);
      try {
        const result = await client.callTool({ name, arguments: args });
        const content = result.content as Array<{ type: string; text?: string }>;
        return { isError: result.isError === true, text: content.map((part) => part.text ?? '').join('\n') };
      } finally {
        await client.close();
      }
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('persona personality proposals and history client', () => {
  it('sends a reason with the markdown only when one is given', async () => {
    const { api, seen } = setup({ 'PUT /api/persona/personality': { success: true, personalityMarkdown: MARKDOWN, personalityUpdatedAt: '2026-12-01T00:00:00Z', version: 2 } });
    await setPersonaPersonality(api, MARIA, MARKDOWN, 'cleanup');
    expect(seen[0]?.body).toMatchObject({ personaId: MARIA, markdown: MARKDOWN, reason: 'cleanup' });
  });

  it('reads a page of the history with limit and before, each version as markdown', async () => {
    const { api, seen } = setup({ 'GET /api/persona/personality/versions': VERSIONS });
    await expect(listPersonaPersonalityVersions(api, { personaId: MARIA, limit: 5, before: 9 })).resolves.toEqual(VERSIONS);
    expect(seen[0]?.path).toBe(`/api/persona/personality/versions?personaId=${MARIA}&limit=5&before=9`);
  });

  it('posts a proposal with markdown', async () => {
    const { api, seen } = setup({ 'POST /api/persona/personality/proposals': { success: true, proposal: PROPOSAL } });
    await expect(proposePersonaPersonalityChange(api, { personaId: MARIA, experimentId: TEST_ID, markdown: MARKDOWN })).resolves.toEqual({
      success: true,
      proposal: PROPOSAL,
    });
    expect(seen[0]).toEqual({ method: 'POST', path: '/api/persona/personality/proposals', body: { personaId: MARIA, experimentId: TEST_ID, markdown: MARKDOWN } });
  });
});

describe('persona_personality_write propose and persona_personality history', () => {
  it.each(['stdio', 'http'] as const)('propose forwards the test and the markdown (%s)', async (kind) => {
    const { call, seen } = setup({ 'POST /api/persona/personality/proposals': { success: true, proposal: PROPOSAL } }, kind);
    const result = await call('persona_personality_write', { action: 'propose', persona: MARIA, experimentId: TEST_ID, markdown: MARKDOWN });
    expect(result.isError).toBe(false);
    expect(result.text).toContain('"status":"applied"');
    expect(seen.at(-1)?.body).toEqual({ personaId: MARIA, experimentId: TEST_ID, markdown: MARKDOWN });
  });

  it('propose refuses a non-uuid experimentId and invalid markdown before calling the server', async () => {
    const badId = setup({});
    expect((await badId.call('persona_personality_write', { action: 'propose', persona: MARIA, experimentId: 'not-a-uuid', markdown: MARKDOWN })).isError).toBe(true);
    expect(badId.seen.some((entry) => entry.path.startsWith('/api/persona/personality/proposals'))).toBe(false);
    const badMarkdown = setup({});
    expect((await badMarkdown.call('persona_personality_write', { action: 'propose', persona: MARIA, experimentId: TEST_ID, markdown: 'hello\n' })).isError).toBe(true);
    expect(badMarkdown.seen.some((entry) => entry.path.startsWith('/api/persona/personality/proposals'))).toBe(false);
  });

  it('history refuses a fractional before before calling the server', async () => {
    const { call, seen } = setup({});
    const result = await call('persona_personality', { action: 'history', persona: MARIA, before: 2.5 });
    expect(result.isError).toBe(true);
    expect(seen.some((entry) => entry.path.startsWith('/api/persona/personality/versions'))).toBe(false);
  });

  it('set passes the reason through', async () => {
    const { call, seen } = setup({ 'PUT /api/persona/personality': { success: true, personalityMarkdown: MARKDOWN, personalityUpdatedAt: '2026-12-01T00:00:00Z', version: 2 } });
    await call('persona_personality_write', { action: 'set', persona: MARIA, markdown: MARKDOWN, reason: 'cleanup' });
    expect(seen.at(-1)?.body).toMatchObject({ personaId: MARIA, markdown: MARKDOWN, reason: 'cleanup' });
  });

  it('history reads the saved versions', async () => {
    const { call, seen } = setup({ 'GET /api/persona/personality/versions': VERSIONS });
    const result = await call('persona_personality', { action: 'history', persona: MARIA, limit: 5 });
    expect(result.isError).toBe(false);
    expect(result.text).toContain('"nextBefore":3');
    expect(seen.at(-1)?.path).toBe(`/api/persona/personality/versions?personaId=${MARIA}&limit=5`);
  });
});
