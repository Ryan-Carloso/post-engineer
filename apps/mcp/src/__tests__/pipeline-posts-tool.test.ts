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

async function connect(client: PostEngineerClient): Promise<Client> {
  const server = createPostEngineerMcpServer(client, 'http');
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), mcp.connect(clientTransport)]);
  return mcp;
}

describe('pipeline_posts update_status thumbnail', () => {
  it('sends the thumbnail upload id with the finished video', async () => {
    const updatePipelineStatus = vi.fn(async () => ({ success: true, post: { id: POST_ID } }));
    const mcp = await connect({ updatePipelineStatus } as unknown as PostEngineerClient);
    try {
      const called = await mcp.callTool({
        name: 'pipeline_posts_write',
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
        name: 'pipeline_posts_write',
        arguments: { action: 'update_status', postId: POST_ID, status: 'video_awaiting_approval', uploadId: UPLOAD_ID, thumbnailUploadId: 'cover.png' },
      });
      expect(called.isError).toBe(true);
      expect(updatePipelineStatus).not.toHaveBeenCalled();
    } finally {
      await mcp.close();
    }
  });
});
