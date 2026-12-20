import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import { PostEngineerClient } from '../client.js';
import { MalformedContractResponseError } from '../contract-response.js';
import { getPersonaBible, setPersonaBible } from '../client-persona-bible.js';

const MARIA = '11111111-1111-4111-8111-111111111111';
const BASE = 'https://api.example.test';
const BIBLE = {
  version: 1,
  summary: 'Maria teaches personal finance without jargon.',
  tone: 'Warm, direct.',
  catchphrases: ['idle money is sad money'],
} as const;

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
        const result = await client.callTool({ name: args.action === 'set' ? 'persona_bible_write' : 'persona_bible', arguments: args });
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

describe('persona bible client', () => {
  it('reads the bible of one persona', async () => {
    const { api, seen } = setup({ 'GET /api/persona/bible': { success: true, bible: BIBLE, bibleUpdatedAt: '2026-12-01T00:00:00Z' } });
    await expect(getPersonaBible(api, MARIA)).resolves.toEqual({ success: true, bible: BIBLE, bibleUpdatedAt: '2026-12-01T00:00:00Z' });
    expect(seen).toEqual([{ method: 'GET', path: `/api/persona/bible?personaId=${MARIA}`, body: undefined }]);
  });

  it('replaces the bible with a PUT carrying personaId and bible', async () => {
    const { api, seen } = setup({ 'PUT /api/persona/bible': { success: true, bible: null, bibleUpdatedAt: null, version: null } });
    await setPersonaBible(api, MARIA, null);
    expect(seen).toEqual([{ method: 'PUT', path: '/api/persona/bible', body: { personaId: MARIA, bible: null } }]);
  });

  it('refuses a malformed server answer', async () => {
    const { api } = setup({ 'GET /api/persona/bible': { success: true, bible: { version: 7 }, bibleUpdatedAt: null } });
    await expect(getPersonaBible(api, MARIA)).rejects.toBeInstanceOf(MalformedContractResponseError);
  });
});

describe('persona_bible tool', () => {
  it.each(['stdio', 'http'] as const)('get returns the stored bible (%s)', async (kind) => {
    const { call, seen } = setup({ 'GET /api/persona/bible': { success: true, bible: BIBLE, bibleUpdatedAt: null } }, kind);
    const result = await call({ action: 'get', persona: MARIA });
    expect(result.isError).toBe(false);
    expect(result.text).toContain('idle money is sad money');
    expect(seen.at(-1)).toMatchObject({ method: 'GET', path: `/api/persona/bible?personaId=${MARIA}` });
  });

  it('set sends the whole bible', async () => {
    const { call, seen } = setup({ 'PUT /api/persona/bible': { success: true, bible: BIBLE, bibleUpdatedAt: '2026-12-01T00:00:00Z', version: 1 } });
    const result = await call({ action: 'set', persona: MARIA, bible: BIBLE });
    expect(result.isError).toBe(false);
    expect(seen.at(-1)).toEqual({ method: 'PUT', path: '/api/persona/bible', body: { personaId: MARIA, bible: BIBLE } });
  });

  it('set with null clears the bible', async () => {
    const { call, seen } = setup({ 'PUT /api/persona/bible': { success: true, bible: null, bibleUpdatedAt: null, version: null } });
    expect((await call({ action: 'set', persona: MARIA, bible: null })).isError).toBe(false);
    expect(seen.at(-1)?.body).toEqual({ personaId: MARIA, bible: null });
  });

  it.each([
    ['an unknown key', { ...BIBLE, mood: 'x' }],
    ['a wrong version', { ...BIBLE, version: 2 }],
    ['an empty list', { version: 1, avoid: [] }],
  ])('set rejects %s before any request', async (_label, bible) => {
    const { call, seen } = setup({});
    const result = await call({ action: 'set', persona: MARIA, bible });
    expect(result.isError).toBe(true);
    expect(seen.filter((entry) => entry.path.startsWith('/api/persona/bible'))).toEqual([]);
  });

  it('tells agents to read before they replace', async () => {
    const server = createPostEngineerMcpServer({} as PostEngineerClient, 'http');
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 't', version: '0.0.0' });
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const { tools } = await client.listTools();
      const write = tools.find((tool) => tool.name === 'persona_bible_write')?.description ?? '';
      const read = tools.find((tool) => tool.name === 'persona_bible')?.description ?? '';
      expect(write).toContain('REPLACES the whole bible');
      expect(write).toContain('call persona_bible (action: get) first');
      expect(read).toContain('To write the bible, use persona_bible_write');
      expect(read).not.toContain('REPLACES');
    } finally {
      await client.close();
    }
  });
});
