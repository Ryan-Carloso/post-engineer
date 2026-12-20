import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import { PostEngineerClient } from '../client.js';
import { MalformedContractResponseError } from '../contract-response.js';
import { setThumbnailTags } from '../thumbnail-tags-action.js';

const BASE = 'https://api.example.test';
const POST_ID = '44444444-4444-4444-8444-444444444444';
const TAGS = { face: 'real_person', expression: 'angry', text: 'long', arrow: false, xMark: true, circle: true, background: 'dark' } as const;
const SAVED = { success: true, thumbnailTags: { tags: TAGS, source: 'agent', updatedAt: '2026-12-20T10:00:00Z' } };

interface Seen {
  method: string;
  path: string;
  body: unknown;
}

function setup(answer: { status: number; body: unknown } = { status: 200, body: SAVED }) {
  const seen: Seen[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      seen.push({
        method: init.method ?? 'GET',
        path: new URL(url).pathname,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      });
      return Response.json(answer.body, { status: answer.status });
    }),
  );
  const api = new PostEngineerClient({ apiKey: 'pe_test', baseUrl: BASE });
  return {
    seen,
    api,
    async call(args: Record<string, unknown>) {
      const server = createPostEngineerMcpServer(api, 'stdio');
      const [a, b] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 't', version: '0.0.0' });
      await Promise.all([server.connect(b), client.connect(a)]);
      try {
        const result = await client.callTool({ name: 'schedules_write', arguments: { action: 'set_thumbnail_tags', ...args } });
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

describe('schedules_write (action: set_thumbnail_tags)', () => {
  it('puts the tags of one post and answers the saved tags', async () => {
    const { call, seen } = setup();
    const result = await call({ postId: POST_ID, tags: TAGS });
    expect(result.isError).toBe(false);
    expect(result.text).toContain('"source":"agent"');
    expect(seen).toEqual([{ method: 'PUT', path: `/api/posts/${POST_ID}/thumbnail-tags`, body: { tags: TAGS } }]);
  });

  it('takes slotId as the alias of postId', async () => {
    const { call, seen } = setup();
    expect((await call({ slotId: POST_ID, tags: TAGS })).isError).toBe(false);
    expect(seen[0]?.path).toBe(`/api/posts/${POST_ID}/thumbnail-tags`);
  });

  it.each([
    ['a value outside the list', { ...TAGS, background: 'purple' }],
    ['an expression without a face', { ...TAGS, face: 'none' }],
    ['an unknown tag', { ...TAGS, logo: true }],
  ])('refuses %s before calling the API', async (_label, tags) => {
    const { call, seen } = setup();
    const result = await call({ postId: POST_ID, tags });
    expect(result.isError).toBe(true);
    expect(seen).toEqual([]);
  });

  it('names the tool, action and field for a key the action does not take', async () => {
    const { call, seen } = setup();
    const result = await call({ postId: POST_ID, tags: TAGS, title: 'x' });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('schedules_write');
    expect(result.text).toContain('title');
    expect(seen).toEqual([]);
  });

  it('passes on the conflict when the owner already set the tags', async () => {
    const { call } = setup({
      status: 409,
      body: { success: false, error: 'The owner set these thumbnail tags, so an agent cannot change them.', code: 'THUMBNAIL_TAGS_OWNER_SET' },
    });
    const result = await call({ postId: POST_ID, tags: TAGS });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('THUMBNAIL_TAGS_OWNER_SET');
  });

  it('refuses a malformed server answer', async () => {
    const { api } = setup({ status: 200, body: { success: true, thumbnailTags: { tags: { ...TAGS, text: 'huge' }, source: 'agent', updatedAt: 'x' } } });
    await expect(setThumbnailTags(api, POST_ID, TAGS)).rejects.toBeInstanceOf(MalformedContractResponseError);
  });
});
