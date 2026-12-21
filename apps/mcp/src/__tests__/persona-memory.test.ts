import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import { PostEngineerClient } from '../client.js';
import { MalformedContractResponseError } from '../contract-response.js';
import { getPersonaContext, listPersonaMemories } from '../client-persona-memory.js';

const MARIA = '11111111-1111-4111-8111-111111111111';
const MEMORY_ID = '33333333-3333-4333-8333-333333333333';
const BASE = 'https://api.example.test';
const MEMORY = {
  id: MEMORY_ID,
  personaId: MARIA,
  kind: 'learning',
  content: 'Hooks with a number got twice the views.',
  source: 'claude-code',
  pinned: true,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
} as const;
const CONTEXT = {
  success: true,
  persona: { id: MARIA, name: 'Maria' },
  personalityMarkdown: '# Personality\n\n## Tone\n\nWarm.\n',
  personalityUpdatedAt: null,
  memories: [MEMORY],
  recentPosts: [
    {
      id: 'p1',
      title: 'Market prices',
      status: 'published',
      slotAt: null,
      publishedAt: '2026-12-02T00:00:00Z',
      views: 950,
      likes: 35,
      comments: 3,
      description: 'Prices at the market.',
      thumbnailUrl: 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg',
      thumbnailTags: { face: 'persona', expression: 'surprised', text: 'short', arrow: true, xMark: false, circle: false, background: 'yellow' },
      spokenText: 'Hoje no mercado os preços subiram.',
      scriptMismatch: false,
      averageViewPercentage: 61.3,
      viewsLift: 1.8,
    },
  ],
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
    async call(args: Record<string, unknown>) {
      const server = createPostEngineerMcpServer(api, kind);
      const [a, b] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 't', version: '0.0.0' });
      await Promise.all([server.connect(b), client.connect(a)]);
      try {
        const write = typeof args.action === 'string' && ['add', 'update', 'delete'].includes(args.action);
        const result = await client.callTool({ name: write ? 'persona_memory_write' : 'persona_memory', arguments: args });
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

describe('persona memory client', () => {
  it('reads the context pack of one persona', async () => {
    const { api, seen } = setup({ 'GET /api/persona/context': CONTEXT });
    await expect(getPersonaContext(api, MARIA)).resolves.toEqual(CONTEXT);
    expect(seen).toEqual([{ method: 'GET', path: `/api/persona/context?personaId=${MARIA}`, body: undefined }]);
  });

  it('lists with optional kind and limit in the query', async () => {
    const { api, seen } = setup({ 'GET /api/persona/memory': { success: true, memories: [MEMORY], total: 1 } });
    await listPersonaMemories(api, MARIA, {});
    await listPersonaMemories(api, MARIA, { kind: 'decision', limit: 5 });
    expect(seen.map((entry) => entry.path)).toEqual([
      `/api/persona/memory?personaId=${MARIA}`,
      `/api/persona/memory?personaId=${MARIA}&kind=decision&limit=5`,
    ]);
  });

  it('refuses a context post whose thumbnail tags are outside the fixed lists', async () => {
    const [post] = CONTEXT.recentPosts;
    const { api } = setup({ 'GET /api/persona/context': { ...CONTEXT, recentPosts: [{ ...post, thumbnailTags: { ...post.thumbnailTags, background: 'purple' } }] } });
    await expect(getPersonaContext(api, MARIA)).rejects.toBeInstanceOf(MalformedContractResponseError);
  });

  it('refuses a malformed server answer', async () => {
    const { api } = setup({ 'GET /api/persona/context': { ...CONTEXT, memories: [{ ...MEMORY, kind: 'rumor' }] } });
    await expect(getPersonaContext(api, MARIA)).rejects.toBeInstanceOf(MalformedContractResponseError);
  });
});

describe('persona_memory tool', () => {
  it.each(['stdio', 'http'] as const)('context returns the personality, memories and posts (%s)', async (kind) => {
    const { call, seen } = setup({ 'GET /api/persona/context': CONTEXT }, kind);
    const result = await call({ action: 'context', persona: MARIA });
    expect(result.isError).toBe(false);
    expect(result.text).toContain('Hooks with a number');
    expect(result.text).toContain('950');
    expect(result.text).toContain('"viewsLift":1.8');
    expect(result.text).toContain('Hoje no mercado');
    expect(result.text).toContain('"background":"yellow"');
    expect(seen.at(-1)).toMatchObject({ method: 'GET', path: `/api/persona/context?personaId=${MARIA}` });
  });

  it('list passes the filters', async () => {
    const { call, seen } = setup({ 'GET /api/persona/memory': { success: true, memories: [], total: 0 } });
    expect((await call({ action: 'list', persona: MARIA, kind: 'note', limit: 10 })).isError).toBe(false);
    expect(seen.at(-1)?.path).toBe(`/api/persona/memory?personaId=${MARIA}&kind=note&limit=10`);
  });

  it('add sends the memory with source agent by default', async () => {
    const { call, seen } = setup({ 'POST /api/persona/memory': { success: true, memory: MEMORY } });
    expect((await call({ action: 'add', persona: MARIA, kind: 'learning', content: MEMORY.content })).isError).toBe(false);
    expect(seen.at(-1)).toEqual({
      method: 'POST',
      path: '/api/persona/memory',
      body: { personaId: MARIA, kind: 'learning', content: MEMORY.content, source: 'agent' },
    });
  });

  it('add keeps an explicit source and pin', async () => {
    const { call, seen } = setup({ 'POST /api/persona/memory': { success: true, memory: MEMORY } });
    await call({ action: 'add', persona: MARIA, kind: 'decision', content: 'No politics.', source: 'sonnet-bot', pinned: true });
    expect(seen.at(-1)?.body).toEqual({ personaId: MARIA, kind: 'decision', content: 'No politics.', source: 'sonnet-bot', pinned: true });
  });

  it('update patches only the given fields by id', async () => {
    const { call, seen } = setup({ [`PATCH /api/persona/memory/${MEMORY_ID}`]: { success: true, memory: { ...MEMORY, pinned: false } } });
    expect((await call({ action: 'update', id: MEMORY_ID, pinned: false })).isError).toBe(false);
    expect(seen.at(-1)).toEqual({ method: 'PATCH', path: `/api/persona/memory/${MEMORY_ID}`, body: { pinned: false } });
  });

  it('delete removes one memory by id', async () => {
    const { call, seen } = setup({ [`DELETE /api/persona/memory/${MEMORY_ID}`]: { success: true, id: MEMORY_ID } });
    expect((await call({ action: 'delete', id: MEMORY_ID })).isError).toBe(false);
    expect(seen.at(-1)).toMatchObject({ method: 'DELETE', path: `/api/persona/memory/${MEMORY_ID}` });
  });

  it.each([
    ['an unknown kind', { action: 'add', persona: MARIA, kind: 'rumor', content: 'x' }],
    ['empty content', { action: 'add', persona: MARIA, kind: 'note', content: '' }],
    ['content over the limit', { action: 'add', persona: MARIA, kind: 'note', content: 'x'.repeat(1001) }],
    ['a missing id', { action: 'delete' }],
  ])('rejects %s before any memory request', async (_label, args) => {
    const { call, seen } = setup({});
    expect((await call(args)).isError).toBe(true);
    expect(seen.filter((entry) => entry.path.startsWith('/api/persona/memory'))).toEqual([]);
  });

  it('tells agents to read context before they write and to avoid duplicates', async () => {
    const server = createPostEngineerMcpServer({} as PostEngineerClient, 'http');
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 't', version: '0.0.0' });
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const { tools } = await client.listTools();
      const description = tools.find((tool) => tool.name === 'persona_memory')?.description ?? '';
      expect(description).toContain('Call context first');
      expect(description).toContain('check list first');
      expect(description).toContain('persona_personality_write');
    } finally {
      await client.close();
    }
  });
});
