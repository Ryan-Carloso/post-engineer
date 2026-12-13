import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import { PostEngineerClient } from '../client.js';

const PERSONA = '11111111-1111-4111-8111-111111111111';
const ITEM = '33333333-3333-4333-8333-333333333333';
const PIPELINE = '44444444-4444-4444-8444-444444444444';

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
    pipelineId: PIPELINE,
    parentItemId: null,
    pipelineVersion: 1,
    nodeId: 'ideas',
    status: 'claimed',
    claimExpiresAt: '2026-06-01T12:15:00.000Z',
    claimToken: '66666666-6666-4666-8666-666666666666',
    loopCount: 0,
    rejectComments: [],
    output: null,
    createdAt: '2026-06-01T12:00:00.000Z',
  },
};

const PERSONA_LIST = { 'GET /api/persona/list': { success: true, personas: [{ id: PERSONA, name: 'Maya' }] } };

const PIPELINE_GRAPH = {
  nodes: [
    { id: 'ideas', type: 'ideas', position: { x: 0, y: 0 }, config: { botRole: 'Ideator', tool: '', claimLeaseMinutes: 15, captions: false } },
    {
      id: 'review',
      type: 'review',
      position: { x: 240, y: 0 },
      config: { botRole: 'Reviewer', tool: '', claimLeaseMinutes: 15, captions: false, instructions: 'Check the hook.' },
    },
    {
      id: 'cut',
      type: 'custom',
      position: { x: 480, y: 0 },
      config: {
        botRole: 'Editor',
        tool: '',
        claimLeaseMinutes: 30,
        captions: true,
        label: 'Color grade',
        instructions: 'Match the previous video.',
        routine: { kind: 'daily', at: '09:30', count: 2 },
      },
    },
    { id: 'publish', type: 'schedule', position: { x: 720, y: 0 }, config: { botRole: 'Publisher', tool: '', claimLeaseMinutes: 15, captions: false } },
  ],
  edges: [
    { id: 'ideas-review', source: 'ideas', target: 'review', kind: 'forward' },
    { id: 'review-cut', source: 'review', target: 'cut', kind: 'forward' },
    { id: 'cut-publish', source: 'cut', target: 'publish', kind: 'forward' },
  ],
};

const PIPELINE_BODY = {
  success: true,
  pipeline: 'promo',
  name: 'Promo cut',
  isDefault: false,
  version: 2,
  nodes: PIPELINE_GRAPH.nodes,
  edges: PIPELINE_GRAPH.edges,
};

const PIPELINE_READ_BODY = {
  ...PIPELINE_BODY,
  counts: { ideas: { ready: 1, claimed: 0 }, review: { ready: 0, claimed: 2 } },
  queue: { ready: 1, claimed: 2, oldestReadyAt: '2026-12-01T09:00:00.000Z' },
};

describe('persona pipeline MCP actions', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('claims the next item at a node through pipeline_posts_write', async () => {
    const { call, seen } = setup({ 'POST /api/pipeline/claim': ITEM_BODY, ...PERSONA_LIST });
    const result = await call('pipeline_posts_write', { action: 'claim', persona: PERSONA, nodeId: 'ideas' });
    expect(result.isError).toBe(false);
    expect(seen.some((entry) => entry.method === 'POST' && entry.path === '/api/pipeline/claim' && (entry.body as { nodeId?: string }).nodeId === 'ideas')).toBe(true);
  });

  it('sends the pipeline slug with a claim', async () => {
    const { call, seen } = setup({ 'POST /api/pipeline/claim': ITEM_BODY, ...PERSONA_LIST });
    const result = await call('pipeline_posts_write', { action: 'claim', persona: PERSONA, nodeId: 'ideas', pipeline: 'promo' });
    expect(result.isError).toBe(false);
    expect(seen.find((entry) => entry.path === '/api/pipeline/claim')?.body).toEqual({ personaId: PERSONA, nodeId: 'ideas', pipeline: 'promo' });
  });

  it('enqueues a payload on the pipeline by slug', async () => {
    const { call, seen } = setup({ 'POST /api/pipeline/items': ITEM_BODY, ...PERSONA_LIST });
    const result = await call('pipeline_posts_write', {
      action: 'enqueue',
      persona: PERSONA,
      pipeline: 'promo',
      item: { text: 'Morning routine', links: ['https://drive.example.test/cut'] },
    });
    expect(result.isError).toBe(false);
    expect(seen.find((entry) => entry.path === '/api/pipeline/items')?.body).toEqual({
      personaId: PERSONA,
      pipeline: 'promo',
      item: { text: 'Morning routine', links: ['https://drive.example.test/cut'] },
    });
  });

  it('enqueues an empty item when no payload is given', async () => {
    const { call, seen } = setup({ 'POST /api/pipeline/items': ITEM_BODY, ...PERSONA_LIST });
    const result = await call('pipeline_posts_write', { action: 'enqueue', persona: PERSONA });
    expect(result.isError).toBe(false);
    expect(seen.find((entry) => entry.path === '/api/pipeline/items')?.body).toEqual({ personaId: PERSONA });
  });

  it('submits every payload of items[] so they fan out', async () => {
    const { call, seen } = setup({ 'POST /api/pipeline/submit': ITEM_BODY });
    const items = [{ text: 'Cut one' }, { text: 'Cut two', media: [{ url: 'https://cdn.example.test/cut.mp4', kind: 'video' }] }];
    const result = await call('pipeline_posts_write', { action: 'submit', itemId: ITEM, claimToken: '66666666-6666-4666-8666-666666666666', items });
    expect(result.isError).toBe(false);
    expect(seen.find((entry) => entry.path === '/api/pipeline/submit')?.body).toEqual({ itemId: ITEM, claimToken: '66666666-6666-4666-8666-666666666666', items });
  });

  it('rejects a submit that omits the items before calling the API', async () => {
    const { call, seen } = setup({});
    const result = await call('pipeline_posts_write', { action: 'submit', itemId: ITEM, claimToken: '66666666-6666-4666-8666-666666666666' });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('items');
    expect(seen).toEqual([]);
  });




  it('reads one pipeline of a persona by slug', async () => {
    const { call, seen } = setup({ 'GET /api/persona/pipeline': PIPELINE_READ_BODY, ...PERSONA_LIST });
    const result = await call('personas', { action: 'get_pipeline', persona: PERSONA, pipeline: 'promo' });
    expect(result.isError).toBe(false);
    const path = seen.find((entry) => entry.path.startsWith('/api/persona/pipeline'))?.path ?? '';
    expect(path).toContain(`personaId=${PERSONA}`);
    expect(path).toContain('pipeline=promo');
  });

  it('answers the queue of a pipeline without claiming anything', async () => {
    const { call, seen } = setup({ 'GET /api/persona/pipeline': PIPELINE_READ_BODY, ...PERSONA_LIST });
    const result = await call('pipeline_posts', { action: 'queue', persona: PERSONA, pipeline: 'promo' });
    expect(result.isError).toBe(false);
    expect(result.text).toContain('oldestReadyAt');
    expect(result.text).toContain('counts');
    const moved = seen.filter((entry) => entry.path.startsWith('/api/pipeline/'));
    expect(moved).toHaveLength(0);
  });

  it('saves a pipeline with its slug, name and isDefault', async () => {
    const { call, seen } = setup({ 'PUT /api/persona/pipeline': PIPELINE_BODY, ...PERSONA_LIST });
    const result = await call('personas_write', {
      action: 'set_pipeline',
      persona: PERSONA,
      pipeline: 'promo',
      name: 'Promo cut',
      isDefault: true,
      nodes: PIPELINE_GRAPH.nodes,
      edges: PIPELINE_GRAPH.edges,
    });
    expect(result.isError).toBe(false);
    expect(seen.find((entry) => entry.method === 'PUT' && entry.path === '/api/persona/pipeline')?.body).toEqual({
      personaId: PERSONA,
      pipeline: 'promo',
      name: 'Promo cut',
      isDefault: true,
      ...PIPELINE_GRAPH,
    });
  });

  it('accepts the review and custom node types and rejects an unknown one', async () => {
    const { call, seen } = setup({ 'PUT /api/persona/pipeline': PIPELINE_BODY, ...PERSONA_LIST });
    const accepted = await call('personas_write', {
      action: 'set_pipeline',
      persona: PERSONA,
      nodes: PIPELINE_GRAPH.nodes,
      edges: PIPELINE_GRAPH.edges,
    });
    expect(accepted.isError).toBe(false);
    expect(seen.find((entry) => entry.method === 'PUT')?.body).toMatchObject({ nodes: PIPELINE_GRAPH.nodes });

    const unknown = PIPELINE_GRAPH.nodes.map((node) => (node.id === 'review' ? { ...node, type: 'storyboard' } : node));
    const result = await call('personas_write', {
      action: 'set_pipeline',
      persona: PERSONA,
      nodes: unknown,
      edges: PIPELINE_GRAPH.edges,
    });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('type');
    expect(seen.filter((entry) => entry.method === 'PUT')).toHaveLength(1);
  });
});
