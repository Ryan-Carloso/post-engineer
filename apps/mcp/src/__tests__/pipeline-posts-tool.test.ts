import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import type { PostEngineerClient } from '../client.js';
import { createPostEngineerMcpServer } from '../index.js';

vi.mock('../analytics.js', () => ({
  mcpTelemetryHeaders: () => ({}),
  withTelemetryHeaders: (_headers: unknown, run: () => Promise<unknown>) => run(),
  withToolCall: (_tool: string, _action: string, run: () => Promise<unknown>) => run(),
  withTracking: (_toolName: string, handler: (args: unknown) => Promise<unknown>) => async (args: unknown) =>
    handler(args),
}));

const POST_ID = '11111111-1111-4111-8111-111111111111';
const UPLOAD_ID = '22222222-2222-4222-8222-222222222222';
const THUMBNAIL_ID = '33333333-3333-4333-8333-333333333333';
const ITEM_ID = '44444444-4444-4444-8444-444444444444';

async function connect(client: PostEngineerClient): Promise<Client> {
  const server = createPostEngineerMcpServer(client, 'http');
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), mcp.connect(clientTransport)]);
  return mcp;
}

function advertisedField(tool: { inputSchema: { properties?: Record<string, unknown> } } | undefined, name: string): unknown {
  const properties = tool?.inputSchema.properties;
  if (typeof properties !== 'object' || properties === null) return undefined;
  return properties[name];
}

function actionEnum(tool: { inputSchema: { properties?: Record<string, unknown> } } | undefined): string[] {
  const action = advertisedField(tool, 'action');
  if (typeof action !== 'object' || action === null || !('enum' in action)) return [];
  const values = (action as { enum?: unknown }).enum;
  return Array.isArray(values) && values.every((entry) => typeof entry === 'string') ? values : [];
}

describe('pipeline_posts surface', () => {
  it('keeps the legacy actions next to the pipeline queue actions', async () => {
    const mcp = await connect({} as unknown as PostEngineerClient);
    try {
      const { tools } = await mcp.listTools();
      const tool = tools.find((entry) => entry.name === 'pipeline_posts');
      expect(actionEnum(tool)).toEqual(
        expect.arrayContaining(['create', 'list', 'update_status', 'enqueue', 'claim', 'submit', 'reject', 'decide']),
      );
      expect(advertisedField(tool, 'items')).toBeDefined();
      expect(advertisedField(tool, 'item')).toBeDefined();
      expect(advertisedField(tool, 'decision')).toBeDefined();
      expect(advertisedField(tool, 'pipeline')).toBeDefined();
      expect(advertisedField(tool, 'text')).toBeDefined();
    } finally {
      await mcp.close();
    }
  });
});

describe('pipeline_posts submit text alias', () => {
  it('submits the deprecated text field as one payload', async () => {
    const request = vi.fn(async () => ({ success: true, item: null }));
    const mcp = await connect({ request, getHeaders: () => ({}) } as unknown as PostEngineerClient);
    try {
      const called = await mcp.callTool({
        name: 'pipeline_posts',
        arguments: { action: 'submit', itemId: ITEM_ID, text: 'the cut' },
      });
      expect(called.isError).toBeFalsy();
      expect(request).toHaveBeenCalledWith(
        '/api/pipeline/submit',
        expect.objectContaining({ body: JSON.stringify({ itemId: ITEM_ID, items: [{ text: 'the cut' }] }) }),
        'submit pipeline item',
      );
    } finally {
      await mcp.close();
    }
  });

  it('refuses a submit that sends neither items nor text', async () => {
    const request = vi.fn();
    const mcp = await connect({ request, getHeaders: () => ({}) } as unknown as PostEngineerClient);
    try {
      const called = await mcp.callTool({ name: 'pipeline_posts', arguments: { action: 'submit', itemId: ITEM_ID } });
      expect(called.isError).toBe(true);
      expect(request).not.toHaveBeenCalled();
    } finally {
      await mcp.close();
    }
  });
});

describe('pipeline_posts update_status thumbnail', () => {
  it('sends the thumbnail upload id with the finished video', async () => {
    const updatePipelineStatus = vi.fn(async () => ({ success: true, post: { id: POST_ID } }));
    const mcp = await connect({ updatePipelineStatus } as unknown as PostEngineerClient);
    try {
      const called = await mcp.callTool({
        name: 'pipeline_posts',
        arguments: { action: 'update_status', postId: POST_ID, status: 'video_awaiting_approval', uploadId: UPLOAD_ID, thumbnailUploadId: THUMBNAIL_ID },
      });
      expect(called.isError).toBeFalsy();
      expect(updatePipelineStatus).toHaveBeenCalledWith(
        POST_ID,
        expect.objectContaining({ status: 'video_awaiting_approval', uploadId: UPLOAD_ID, thumbnailUploadId: THUMBNAIL_ID }),
      );
    } finally {
      await mcp.close();
    }
  });

  it('rejects a thumbnail upload id that is not a UUID before calling the API', async () => {
    const updatePipelineStatus = vi.fn(async () => ({ success: true }));
    const mcp = await connect({ updatePipelineStatus } as unknown as PostEngineerClient);
    try {
      const called = await mcp.callTool({
        name: 'pipeline_posts',
        arguments: { action: 'update_status', postId: POST_ID, status: 'video_awaiting_approval', uploadId: UPLOAD_ID, thumbnailUploadId: 'cover.png' },
      });
      expect(called.isError).toBe(true);
      expect(updatePipelineStatus).not.toHaveBeenCalled();
    } finally {
      await mcp.close();
    }
  });
});
