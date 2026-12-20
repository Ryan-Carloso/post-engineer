import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import { PostEngineerClient } from '../client.js';

const MARIA = '11111111-1111-4111-8111-111111111111';
const TEST_ID = '33333333-3333-4333-8333-333333333333';
const BASE = 'https://api.example.test';
const TEST = {
  id: TEST_ID,
  personaId: MARIA,
  provider: 'youtube',
  accountId: 'UC1',
  variable: 'thumbnail',
  metric: 'views_lift',
  hypothesis: 'A red X lifts views',
  variantA: { name: 'Red X', description: 'Thumbnail with a red X' },
  variantB: { name: 'No X', description: 'Thumbnail without an X' },
  thumbnailTag: 'xMark',
  targetPerVariant: 10,
  status: 'running',
  stoppedBy: null,
  queuePosition: 1,
  createdAt: '2026-12-01T00:00:00Z',
  startedAt: '2026-12-01T00:00:00Z',
  endedAt: null,
  result: null,
};
const ACCOUNTS = {
  authenticated: true,
  refreshPending: false,
  accounts: [{ provider: 'youtube', recordId: 'rec-1', channelId: 'UC1', channelName: 'Maria Cooks', connectedAt: 1, lastUsed: 1 }],
  message: 'ok',
};
const ASSIGNMENT = {
  assignmentId: '44444444-4444-4444-8444-444444444444',
  experimentId: TEST_ID,
  variable: 'thumbnail',
  arm: 'a',
  armIndex: 1,
  variant: TEST.variantA,
  thumbnailTag: 'xMark',
  expiresAt: '2026-12-03T00:00:00Z',
};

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
      seen.push({ method, path: `${parsed.pathname}${parsed.search}`, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
      return Response.json(routes[`${method} ${parsed.pathname}`] ?? { success: true });
    }),
  );
  const api = new PostEngineerClient({ apiKey: 'pe_test', baseUrl: BASE });
  return {
    seen,
    async call(name: string, args: Record<string, unknown>) {
      const server = createPostEngineerMcpServer(api, 'stdio');
      const [a, b] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 't', version: '0.0.0' });
      await Promise.all([server.connect(b), client.connect(a)]);
      try {
        const result = await client.callTool({ name, arguments: args });
        const content = Array.isArray(result.content) ? result.content : [];
        const text = content.map((part: { text?: unknown }) => (typeof part.text === 'string' ? part.text : '')).join('\n');
        return { isError: result.isError === true, text };
      } finally {
        await client.close();
      }
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const QUEUE = {
  action: 'queue',
  persona: MARIA,
  account: 'Maria Cooks',
  variable: 'thumbnail',
  hypothesis: 'A red X lifts views',
  variants: [TEST.variantA, TEST.variantB],
  targetPerVariant: 10,
  thumbnailTag: 'xMark',
};

describe('experiments_write', () => {
  it('queues a test on the resolved YouTube account with variant A and B', async () => {
    const { call, seen } = setup({ 'GET /api/account': ACCOUNTS, 'POST /api/experiments/tests': { success: true, test: TEST } });
    const result = await call('experiments_write', QUEUE);
    expect(result.isError).toBe(false);
    expect(seen.find((entry) => entry.path === '/api/experiments/tests')?.body).toEqual({
      personaId: MARIA,
      accountId: 'UC1',
      variable: 'thumbnail',
      hypothesis: 'A red X lifts views',
      variantA: TEST.variantA,
      variantB: TEST.variantB,
      targetPerVariant: 10,
      thumbnailTag: 'xMark',
    });
  });

  it('refuses a queue without exactly two variants before calling the server', async () => {
    const { call, seen } = setup({ 'GET /api/account': ACCOUNTS });
    const result = await call('experiments_write', { ...QUEUE, variants: [TEST.variantA] });
    expect(result.isError).toBe(true);
    expect(seen.some((entry) => entry.path === '/api/experiments/tests')).toBe(false);
  });

  it('refuses a queue without targetPerVariant: the server never picks it', async () => {
    const { targetPerVariant: _omitted, ...rest } = QUEUE;
    const { call, seen } = setup({ 'GET /api/account': ACCOUNTS });
    const result = await call('experiments_write', rest);
    expect(result.isError).toBe(true);
    expect(result.text).toContain('targetPerVariant');
    expect(seen.some((entry) => entry.path === '/api/experiments/tests')).toBe(false);
  });

  it('asks the server for the variant of the next post', async () => {
    const { call, seen } = setup({ 'GET /api/account': ACCOUNTS, 'POST /api/experiments/tests/next-variant': { success: true, assignment: ASSIGNMENT } });
    const result = await call('experiments_write', { action: 'next_variant', persona: MARIA, account: 'UC1' });
    expect(result.text).toContain(ASSIGNMENT.assignmentId);
    expect(seen.find((entry) => entry.path === '/api/experiments/tests/next-variant')?.body).toEqual({ personaId: MARIA, accountId: 'UC1' });
  });

  it('names an unknown account instead of asking with it', async () => {
    const { call, seen } = setup({ 'GET /api/account': ACCOUNTS });
    const result = await call('experiments_write', { action: 'next_variant', persona: MARIA, account: 'UC-unknown' });
    expect(result.isError).toBe(true);
    expect(seen.some((entry) => entry.path === '/api/experiments/tests/next-variant')).toBe(false);
  });

  it('stops a test by id', async () => {
    const { call, seen } = setup({ [`POST /api/experiments/tests/${TEST_ID}/stop`]: { success: true, test: { ...TEST, status: 'stopped', stoppedBy: 'agent', endedAt: '2026-12-02T00:00:00Z' } } });
    const result = await call('experiments_write', { action: 'stop', id: TEST_ID });
    expect(result.isError).toBe(false);
    expect(seen).toEqual([{ method: 'POST', path: `/api/experiments/tests/${TEST_ID}/stop`, body: undefined }]);
  });

  it('points a read action to the read tool', async () => {
    const { call } = setup({});
    const result = await call('experiments_write', { action: 'tests', persona: MARIA });
    expect(result.text).toContain('experiments');
    expect(result.isError).toBe(true);
  });
});

describe('experiments (action: tests)', () => {
  it('lists the tests of a persona', async () => {
    const { call, seen } = setup({ 'GET /api/experiments/tests': { success: true, tests: [TEST] } });
    const result = await call('experiments', { action: 'tests', persona: MARIA });
    expect(result.text).toContain('A red X lifts views');
    expect(seen.map((entry) => entry.path)).toContain(`/api/experiments/tests?personaId=${MARIA}`);
  });
});
