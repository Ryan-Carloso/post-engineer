import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import { PostEngineerClient } from '../client.js';
import { MalformedContractResponseError } from '../contract-response.js';
import { getPersonaPersonality, setPersonaPersonality } from '../client-persona-personality.js';

const MARIA = '11111111-1111-4111-8111-111111111111';
const BASE = 'https://api.example.test';
const BIBLE = {
  version: 1,
  summary: 'Maria teaches personal finance without jargon.',
  tone: 'Warm, direct.',
  catchphrases: ['idle money is sad money'],
} as const;
const MARKDOWN = '# Personality\n\n## Summary\n\nMaria teaches personal finance without jargon.\n\n## Tone\n\nWarm, direct.\n\n## Catchphrases\n\n- idle money is sad money\n';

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
        const result = await client.callTool({ name: args.action === 'set' || args.action === 'propose' ? 'persona_personality_write' : 'persona_personality', arguments: args });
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

describe('persona personality client', () => {
  it('reads the personality of one persona as markdown', async () => {
    const { api, seen } = setup({ 'GET /api/persona/bible': { success: true, bible: BIBLE, bibleUpdatedAt: '2026-12-01T00:00:00Z' } });
    await expect(getPersonaPersonality(api, MARIA)).resolves.toEqual({
      success: true,
      personalityMarkdown: MARKDOWN,
      personalityUpdatedAt: '2026-12-01T00:00:00Z',
    });
    expect(seen).toEqual([{ method: 'GET', path: `/api/persona/bible?personaId=${MARIA}`, body: undefined }]);
  });

  it('renders a null personality as the title alone', async () => {
    const { api } = setup({ 'GET /api/persona/bible': { success: true, bible: null, bibleUpdatedAt: null } });
    await expect(getPersonaPersonality(api, MARIA)).resolves.toEqual({
      success: true,
      personalityMarkdown: '# Personality\n',
      personalityUpdatedAt: null,
    });
  });

  it('parses markdown and replaces the personality with a PUT carrying personaId and bible', async () => {
    const { api, seen } = setup({ 'PUT /api/persona/bible': { success: true, bible: BIBLE, bibleUpdatedAt: '2026-12-01T00:00:00Z', version: 2 } });
    await expect(setPersonaPersonality(api, MARIA, MARKDOWN)).resolves.toEqual({
      success: true,
      personalityMarkdown: MARKDOWN,
      personalityUpdatedAt: '2026-12-01T00:00:00Z',
      version: 2,
    });
    expect(seen).toEqual([{ method: 'PUT', path: '/api/persona/bible', body: { personaId: MARIA, bible: BIBLE } }]);
  });

  it('refuses a malformed server answer', async () => {
    const { api } = setup({ 'GET /api/persona/bible': { success: true, bible: { version: 7 }, bibleUpdatedAt: null } });
    await expect(getPersonaPersonality(api, MARIA)).rejects.toBeInstanceOf(MalformedContractResponseError);
  });
});

describe('persona_personality tool', () => {
  it.each(['stdio', 'http'] as const)('get returns the stored personality as markdown (%s)', async (kind) => {
    const { call, seen } = setup({ 'GET /api/persona/bible': { success: true, bible: BIBLE, bibleUpdatedAt: null } }, kind);
    const result = await call({ action: 'get', persona: MARIA });
    expect(result.isError).toBe(false);
    expect(result.text).toContain('idle money is sad money');
    expect(result.text).toContain('personalityMarkdown');
    expect(seen.at(-1)).toMatchObject({ method: 'GET', path: `/api/persona/bible?personaId=${MARIA}` });
  });

  it('set sends the parsed bible and returns markdown and version', async () => {
    const { call, seen } = setup({ 'PUT /api/persona/bible': { success: true, bible: BIBLE, bibleUpdatedAt: '2026-12-01T00:00:00Z', version: 1 } });
    const result = await call({ action: 'set', persona: MARIA, markdown: MARKDOWN });
    expect(result.isError).toBe(false);
    expect(result.text).toContain('"version":1');
    expect(seen.at(-1)).toEqual({ method: 'PUT', path: '/api/persona/bible', body: { personaId: MARIA, bible: BIBLE } });
  });

  it('set with title-only markdown clears the personality', async () => {
    const { call, seen } = setup({ 'PUT /api/persona/bible': { success: true, bible: null, bibleUpdatedAt: null, version: null } });
    expect((await call({ action: 'set', persona: MARIA, markdown: '# Personality\n' })).isError).toBe(false);
    expect(seen.at(-1)?.body).toEqual({ personaId: MARIA, bible: null });
  });

  it.each([
    ['an unknown section', '# Personality\n\n## Mood\n\nx\n'],
    ['content before the first section', 'hello\n'],
    ['a non-bullet line in a list section', '# Personality\n\n## Catchphrases\n\nWarm\n'],
  ])('set rejects %s before any request', async (_label, markdown) => {
    const { call, seen } = setup({});
    const result = await call({ action: 'set', persona: MARIA, markdown });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('markdown:');
    expect(seen.filter((entry) => entry.path.startsWith('/api/persona/bible'))).toEqual([]);
  });

  it('set with title-only markdown and a reason fails before any request', async () => {
    const { call, seen } = setup({});
    const result = await call({ action: 'set', persona: MARIA, markdown: '# Personality\n', reason: 'cleanup' });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('a cleared personality takes no reason');
    expect(seen.filter((entry) => entry.path.startsWith('/api/persona/bible'))).toEqual([]);
  });

  it('set rejects markdown over the UTF-8 byte cap at the tool schema, before any request', async () => {
    const { call, seen } = setup({});
    const markdown = `## Summary\n\n${'é'.repeat(40000)}\n`;
    const result = await call({ action: 'set', persona: MARIA, markdown });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('Input validation error');
    expect(result.text).toContain('at most 16384 bytes at markdown');
    expect(seen.filter((entry) => entry.path.startsWith('/api/persona/bible'))).toEqual([]);
  });

  it('set rejects the old bible field before any request', async () => {
    const { call, seen } = setup({});
    const result = await call({ action: 'set', persona: MARIA, bible: BIBLE });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('"bible" is not a field of');
    expect(seen.filter((entry) => entry.path.startsWith('/api/persona/bible'))).toEqual([]);
  });

  it('tells agents to read before they replace', async () => {
    const server = createPostEngineerMcpServer({} as PostEngineerClient, 'http');
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 't', version: '0.0.0' });
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const { tools } = await client.listTools();
      const write = tools.find((tool) => tool.name === 'persona_personality_write')?.description ?? '';
      const read = tools.find((tool) => tool.name === 'persona_personality')?.description ?? '';
      expect(write).toContain('REPLACES the whole personality');
      expect(write).toContain('call persona_personality (action: get) first');
      expect(read).toContain('To write, use persona_personality_write');
      expect(read).not.toContain('REPLACES');
    } finally {
      await client.close();
    }
  });
});
