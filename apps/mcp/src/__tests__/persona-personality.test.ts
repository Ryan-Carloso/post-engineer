import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import { PostEngineerClient } from '../client.js';
import { MalformedContractResponseError } from '../contract-response.js';
import { getPersonaPersonality, setPersonaPersonality } from '../client-persona-personality.js';

const MARIA = '11111111-1111-4111-8111-111111111111';
const BASE = 'https://api.example.test';
const MARKDOWN = '# Personality\n\n## Summary\n\nMaria teaches personal finance without jargon.\n\n## Tone\n\nWarm, direct.\n\n## Catchphrases\n\n- idle money is sad money\n';

interface Seen {
  method: string;
  path: string;
  body: unknown;
}

interface RouteReply {
  status: number;
  body: unknown;
}

function isRouteReply(value: unknown): value is RouteReply {
  return typeof value === 'object' && value !== null && 'status' in value && 'body' in value;
}

function setup(routes: Record<string, unknown>, kind: 'stdio' | 'http' = 'stdio') {
  const seen: Seen[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const parsed = new URL(url);
      const method = init.method ?? 'GET';
      seen.push({ method, path: `${parsed.pathname}${parsed.search}`, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
      const route = routes[`${method} ${parsed.pathname}`] ?? { success: true };
      return isRouteReply(route) ? Response.json(route.body, { status: route.status }) : Response.json(route);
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
        const result = await client.callTool({ name: args.action === 'set' ? 'persona_personality_write' : 'persona_personality', arguments: args });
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
    const { api, seen } = setup({ 'GET /api/persona/personality': { success: true, personalityMarkdown: MARKDOWN, personalityUpdatedAt: '2026-12-01T00:00:00Z', version: 2 } });
    await expect(getPersonaPersonality(api, MARIA)).resolves.toEqual({
      success: true,
      personalityMarkdown: MARKDOWN,
      personalityUpdatedAt: '2026-12-01T00:00:00Z',
      version: 2,
    });
    expect(seen).toEqual([{ method: 'GET', path: `/api/persona/personality?personaId=${MARIA}`, body: undefined }]);
  });

  it('reads a null version when nobody saved a personality yet', async () => {
    const { api } = setup({ 'GET /api/persona/personality': { success: true, personalityMarkdown: '# Personality\n', personalityUpdatedAt: null, version: null } });
    await expect(getPersonaPersonality(api, MARIA)).resolves.toMatchObject({ version: null });
  });

  it('parses markdown and PUTs it with a writeId', async () => {
    const { api, seen } = setup({ 'PUT /api/persona/personality': { success: true, personalityMarkdown: MARKDOWN, personalityUpdatedAt: '2026-12-01T00:00:00Z', version: 2 } });
    await expect(setPersonaPersonality(api, MARIA, MARKDOWN)).resolves.toEqual({
      success: true,
      personalityMarkdown: MARKDOWN,
      personalityUpdatedAt: '2026-12-01T00:00:00Z',
      version: 2,
    });
    expect(seen[0]?.method).toBe('PUT');
    expect(seen[0]?.path).toBe('/api/persona/personality');
    expect(seen[0]?.body).toMatchObject({ personaId: MARIA, markdown: MARKDOWN });
    expect((seen[0]?.body as { writeId: string }).writeId).toMatch(/^[0-9a-f-]{36}$/);
    expect(seen[0]?.body).not.toHaveProperty('expectedVersion');
  });

  it.each([
    ['the version read by get', 2],
    ['null when get read no version', null],
  ])('PUTs expectedVersion as %s', async (_label, expectedVersion) => {
    const { api, seen } = setup({ 'PUT /api/persona/personality': { success: true, personalityMarkdown: MARKDOWN, personalityUpdatedAt: '2026-12-01T00:00:00Z', version: 3 } });
    await setPersonaPersonality(api, MARIA, MARKDOWN, undefined, expectedVersion);
    expect(seen[0]?.body).toHaveProperty('expectedVersion', expectedVersion);
  });

  it('refuses a malformed server answer', async () => {
    const { api } = setup({ 'GET /api/persona/personality': { success: true, personalityMarkdown: 7, personalityUpdatedAt: null, version: 1 } });
    await expect(getPersonaPersonality(api, MARIA)).rejects.toBeInstanceOf(MalformedContractResponseError);
  });
});

describe('persona_personality tool', () => {
  it.each(['stdio', 'http'] as const)('get returns the stored personality as markdown (%s)', async (kind) => {
    const { call, seen } = setup({ 'GET /api/persona/personality': { success: true, personalityMarkdown: MARKDOWN, personalityUpdatedAt: null, version: 1 } }, kind);
    const result = await call({ action: 'get', persona: MARIA });
    expect(result.isError).toBe(false);
    expect(result.text).toContain('idle money is sad money');
    expect(result.text).toContain('personalityMarkdown');
    expect(result.text).toContain('"version":1');
    expect(seen.at(-1)).toMatchObject({ method: 'GET', path: `/api/persona/personality?personaId=${MARIA}` });
  });

  it('set sends the markdown and returns markdown and version', async () => {
    const { call, seen } = setup({ 'PUT /api/persona/personality': { success: true, personalityMarkdown: MARKDOWN, personalityUpdatedAt: '2026-12-01T00:00:00Z', version: 1 } });
    const result = await call({ action: 'set', persona: MARIA, markdown: MARKDOWN });
    expect(result.isError).toBe(false);
    expect(result.text).toContain('"version":1');
    expect(seen.at(-1)).toMatchObject({ method: 'PUT', path: '/api/persona/personality' });
    expect(seen.at(-1)?.body).toMatchObject({ personaId: MARIA, markdown: MARKDOWN });
  });

  it('set forwards expectedVersion so a concurrent save conflicts instead of being overwritten', async () => {
    const { call, seen } = setup({ 'PUT /api/persona/personality': { success: true, personalityMarkdown: MARKDOWN, personalityUpdatedAt: '2026-12-01T00:00:00Z', version: 3 } });
    const result = await call({ action: 'set', persona: MARIA, markdown: MARKDOWN, expectedVersion: 2 });
    expect(result.isError).toBe(false);
    expect(seen.at(-1)?.body).toHaveProperty('expectedVersion', 2);
  });

  it('set surfaces a 409 version conflict as an error naming the conflict', async () => {
    const { call } = setup({
      'PUT /api/persona/personality': { status: 409, body: { success: false, error: 'personality version conflict: expected 2, current 3' } },
    });
    const result = await call({ action: 'set', persona: MARIA, markdown: MARKDOWN, expectedVersion: 2 });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('409');
    expect(result.text).toContain('version conflict');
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
    expect(seen.filter((entry) => entry.path.startsWith('/api/persona/personality'))).toEqual([]);
  });

  it('set with title-only markdown and a reason fails before any request', async () => {
    const { call, seen } = setup({});
    const result = await call({ action: 'set', persona: MARIA, markdown: '# Personality\n', reason: 'cleanup' });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('a cleared personality takes no reason');
    expect(seen.filter((entry) => entry.path.startsWith('/api/persona/personality'))).toEqual([]);
  });

  it('set rejects markdown over the UTF-8 byte cap before any request', async () => {
    const { call, seen } = setup({});
    const markdown = `## Summary\n\n${'é'.repeat(40000)}\n`;
    const result = await call({ action: 'set', persona: MARIA, markdown });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('at most 65536 bytes');
    expect(seen.filter((entry) => entry.path.startsWith('/api/persona/personality'))).toEqual([]);
  });

  it('set rejects the old bible field before any request', async () => {
    const { call, seen } = setup({});
    const result = await call({ action: 'set', persona: MARIA, bible: { version: 1 } });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('"bible" is not a field of');
    expect(seen.filter((entry) => entry.path.startsWith('/api/persona/personality'))).toEqual([]);
  });

  it('advertises that propose markdown cannot be title-only while set title-only clears', async () => {
    const server = createPostEngineerMcpServer({} as PostEngineerClient, 'http');
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 't', version: '0.0.0' });
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const { tools } = await client.listTools();
      const write = tools.find((tool) => tool.name === 'persona_personality_write');
      const properties = write?.inputSchema.properties as Record<string, { description?: string }>;
      expect(properties.markdown?.description).toContain('Title-only clears.');
      expect(properties.markdown?.description).toContain('[propose: Max 65536 bytes; not title-only.]');
      expect(properties.expectedVersion?.description).toContain('null if none');
    } finally {
      await client.close();
    }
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
      expect(write).toContain('expectedVersion=its version/null');
      expect(read).toContain('To write, use persona_personality_write');
      expect(read).not.toContain('REPLACES');
    } finally {
      await client.close();
    }
  });
});
