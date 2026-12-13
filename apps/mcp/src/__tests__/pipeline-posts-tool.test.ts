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

const ITEM_ID = '44444444-4444-4444-8444-444444444444';
const CLAIM_TOKEN = '66666666-6666-4666-8666-666666666666';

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

describe('pipeline_posts_write surface', () => {
  it('offers only the pipeline write actions', async () => {
    const mcp = await connect({} as unknown as PostEngineerClient);
    try {
      const { tools } = await mcp.listTools();
      const tool = tools.find((entry) => entry.name === 'pipeline_posts_write');
      expect(actionEnum(tool)).toEqual(['enqueue', 'claim', 'submit']);
      expect(advertisedField(tool, 'items')).toBeDefined();
      expect(advertisedField(tool, 'item')).toBeDefined();
      expect(advertisedField(tool, 'pipeline')).toBeDefined();
      expect(advertisedField(tool, 'text')).toBeDefined();
    } finally {
      await mcp.close();
    }
  });
});

describe('pipeline_posts_write submit text alias', () => {
  it('submits the deprecated text field as one payload', async () => {
    const request = vi.fn(async () => ({ success: true, item: null }));
    const mcp = await connect({ request, getHeaders: () => ({}) } as unknown as PostEngineerClient);
    try {
      const called = await mcp.callTool({
        name: 'pipeline_posts_write',
        arguments: { action: 'submit', itemId: ITEM_ID, claimToken: CLAIM_TOKEN, text: 'the cut' },
      });
      expect(called.isError).toBeFalsy();
      expect(request).toHaveBeenCalledWith(
        '/api/pipeline/submit',
        expect.objectContaining({ body: JSON.stringify({ itemId: ITEM_ID, claimToken: CLAIM_TOKEN, items: [{ text: 'the cut' }] }) }),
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
      const called = await mcp.callTool({ name: 'pipeline_posts_write', arguments: { action: 'submit', itemId: ITEM_ID, claimToken: CLAIM_TOKEN } });
      expect(called.isError).toBe(true);
      expect(request).not.toHaveBeenCalled();
    } finally {
      await mcp.close();
    }
  });
  it('refuses a submit that sends items and text together', async () => {
    const request = vi.fn();
    const mcp = await connect({ request, getHeaders: () => ({}) } as unknown as PostEngineerClient);
    try {
      const called = await mcp.callTool({
        name: 'pipeline_posts_write',
        arguments: { action: 'submit', itemId: ITEM_ID, claimToken: CLAIM_TOKEN, items: [{ text: 'a' }], text: 'b' },
      });
      expect(called.isError).toBe(true);
      expect(request).not.toHaveBeenCalled();
    } finally {
      await mcp.close();
    }
  });

  it('refuses an enqueue that sends item and text together', async () => {
    const request = vi.fn();
    const mcp = await connect({ request, getHeaders: () => ({}) } as unknown as PostEngineerClient);
    try {
      const called = await mcp.callTool({
        name: 'pipeline_posts_write',
        arguments: {
          action: 'enqueue',
          persona: '11111111-1111-4111-8111-111111111111',
          item: { text: 'a' },
          text: 'b',
        },
      });
      expect(called.isError).toBe(true);
      expect(request).not.toHaveBeenCalled();
    } finally {
      await mcp.close();
    }
  });
});
