import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import { PostEngineerClient } from '../client.js';

const PERSONA = '11111111-1111-4111-8111-111111111111';
const ITEM = '33333333-3333-4333-8333-333333333333';

interface Seen {
  method: string;
  path: string;
  body: unknown;
}

function setup(routes: Record<string, unknown>) {
  const seen: Seen[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const parsed = new URL(url);
      const method = init.method ?? 'GET';
      seen.push({
        method,
        path: `${parsed.pathname}${parsed.search}`,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      const payload = routes[`${method} ${parsed.pathname}`];
      return Response.json(payload ?? { success: true, item: null });
    }),
  );
  const api = new PostEngineerClient({ apiKey: 'pe_test', baseUrl: 'https://api.example.test' });
  return {
    seen,
    async call(name: string, args: Record<string, unknown>) {
      const server = createPostEngineerMcpServer(api, 'stdio');
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 't', version: '0.0.0' });
      await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
      try {
        const result = await client.callTool({ name, arguments: args });
        return { isError: result.isError === true, text: JSON.stringify(result.content) };
      } finally {
        await client.close();
      }
    },
  };
}

const ITEM_BODY = {
  success: true,
  item: {
    id: ITEM,
    personaId: PERSONA,
    pipelineVersion: 1,
    nodeId: 'ideas',
    status: 'claimed',
    claimExpiresAt: '2026-06-01T12:15:00.000Z',
    loopCount: 0,
    rejectComments: [],
    output: null,
    createdAt: '2026-06-01T12:00:00.000Z',
  },
};

describe('persona pipeline MCP actions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('claims the next item at a node through pipeline_posts', async () => {
    const { call, seen } = setup({ 'POST /api/pipeline/claim': ITEM_BODY, 'GET /api/persona/list': { success: true, personas: [{ id: PERSONA, name: 'Maya' }] } });
    const result = await call('pipeline_posts_write', { action: 'claim', persona: PERSONA, nodeId: 'ideas' });
    expect(result.isError).toBe(false);
    expect(seen.some((entry) => entry.method === 'POST' && entry.path === '/api/pipeline/claim' && (entry.body as { nodeId?: string }).nodeId === 'ideas')).toBe(true);
  });

  it('rejects a submit that omits the output text before calling the API', async () => {
    const { call, seen } = setup({});
    const result = await call('pipeline_posts_write', { action: 'submit', itemId: ITEM });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('text');
    expect(seen).toEqual([]);
  });
});
