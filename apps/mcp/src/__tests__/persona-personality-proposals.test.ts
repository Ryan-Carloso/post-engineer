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
const VERSIONS = {
  success: true,
  versions: [
    { version: 3, author: 'agent', origin: 'proposal_auto', proposalId: PROPOSAL.id, reason: PROPOSAL.reason, evidencePostIds: ['p1'], restoredFrom: null, createdAt: '2026-12-11T00:00:00Z', bible: { version: 1, tone: 'Curious' } },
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
  it('sends a reason with the parsed bible only when one is given', async () => {
    const { api, seen } = setup({ 'PUT /api/persona/bible': { success: true, bible: null, bibleUpdatedAt: null, version: null } });
    await setPersonaPersonality(api, MARIA, '# Personality\n\n## Tone\n\ncalm\n', 'cleanup');
    expect(seen[0]?.body).toEqual({ personaId: MARIA, bible: { version: 1, tone: 'calm' }, reason: 'cleanup' });
  });

  it('reads a page of the history with limit and before, each version as markdown', async () => {
    const { api, seen } = setup({ 'GET /api/persona/bible/versions': VERSIONS });
    await expect(listPersonaPersonalityVersions(api, { personaId: MARIA, limit: 5, before: 9 })).resolves.toEqual({
      success: true,
      versions: [
        {
          version: 3,
          author: 'agent',
          reason: PROPOSAL.reason,
          evidencePostIds: ['p1'],
          restoredFrom: null,
          createdAt: '2026-12-11T00:00:00Z',
          markdown: '# Personality\n\n## Tone\n\nCurious\n',
        },
      ],
      nextBefore: 3,
    });
    expect(seen[0]?.path).toBe(`/api/persona/bible/versions?personaId=${MARIA}&limit=5&before=9`);
  });

  it('posts a proposal', async () => {
    const { api, seen } = setup({ 'POST /api/persona/bible/proposals': { success: true, proposal: PROPOSAL } });
    await expect(proposePersonaPersonalityChange(api, { personaId: MARIA, experimentId: TEST_ID, changes: { tone: 'Curious' } })).resolves.toEqual({
      success: true,
      proposal: PROPOSAL,
    });
    expect(seen[0]).toEqual({ method: 'POST', path: '/api/persona/bible/proposals', body: { personaId: MARIA, experimentId: TEST_ID, changes: { tone: 'Curious' } } });
  });
});

describe('persona_personality_write propose and persona_personality history', () => {
  it.each(['stdio', 'http'] as const)('propose forwards the test and the changes (%s)', async (kind) => {
    const { call, seen } = setup({ 'POST /api/persona/bible/proposals': { success: true, proposal: PROPOSAL } }, kind);
    const result = await call('persona_personality_write', { action: 'propose', persona: MARIA, experimentId: TEST_ID, changes: { tone: 'Curious' } });
    expect(result.isError).toBe(false);
    expect(result.text).toContain('"status":"applied"');
    expect(seen.at(-1)?.body).toEqual({ personaId: MARIA, experimentId: TEST_ID, changes: { tone: 'Curious' } });
  });

  it('propose refuses a change of three fields, the version and an unknown field before calling the server', async () => {
    for (const changes of [{ tone: 'a', notes: 'b', pillars: ['c'] }, { version: 1 }, { mood: 'x' }]) {
      const { call, seen } = setup({});
      const result = await call('persona_personality_write', { action: 'propose', persona: MARIA, experimentId: TEST_ID, changes });
      expect(result.isError).toBe(true);
      expect(seen.some((entry) => entry.path.startsWith('/api/persona/bible/proposals'))).toBe(false);
    }
  });

  it('propose refuses a non-uuid experimentId before calling the server', async () => {
    const { call, seen } = setup({});
    const result = await call('persona_personality_write', { action: 'propose', persona: MARIA, experimentId: 'not-a-uuid', changes: { tone: 'Curious' } });
    expect(result.isError).toBe(true);
    expect(seen.some((entry) => entry.path.startsWith('/api/persona/bible/proposals'))).toBe(false);
  });

  it('history refuses a fractional before before calling the server', async () => {
    const { call, seen } = setup({});
    const result = await call('persona_personality', { action: 'history', persona: MARIA, before: 2.5 });
    expect(result.isError).toBe(true);
    expect(seen.some((entry) => entry.path.startsWith('/api/persona/bible/versions'))).toBe(false);
  });

  it('set passes the reason through', async () => {
    const { call, seen } = setup({ 'PUT /api/persona/bible': { success: true, bible: null, bibleUpdatedAt: null, version: null } });
    await call('persona_personality_write', { action: 'set', persona: MARIA, markdown: '# Personality\n\n## Tone\n\ncalm\n', reason: 'cleanup' });
    expect(seen.at(-1)?.body).toEqual({ personaId: MARIA, bible: { version: 1, tone: 'calm' }, reason: 'cleanup' });
  });

  it('history reads the saved versions', async () => {
    const { call, seen } = setup({ 'GET /api/persona/bible/versions': VERSIONS });
    const result = await call('persona_personality', { action: 'history', persona: MARIA, limit: 5 });
    expect(result.isError).toBe(false);
    expect(result.text).toContain('"nextBefore":3');
    expect(seen.at(-1)?.path).toBe(`/api/persona/bible/versions?personaId=${MARIA}&limit=5`);
  });
});
