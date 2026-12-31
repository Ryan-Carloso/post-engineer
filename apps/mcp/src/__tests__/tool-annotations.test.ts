import { describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createPostEngineerMcpServer } from '../index.js';
import { serveHttpTransport, type HttpTransportHandle } from '../http-transport.js';
import type { PostEngineerClient } from '../client.js';

vi.mock('../analytics.js', () => ({
  mcpTelemetryHeaders: () => ({}),
  withTelemetryHeaders: (_headers: unknown, run: () => Promise<unknown>) => run(),
  withToolCall: (_tool: string, _action: string, run: () => Promise<unknown>) => run(),
  withTracking: (_toolName: string, handler: (args: unknown) => Promise<unknown>) => async (args: unknown) => {
    return handler(args);
  },
}));

const READ_ONLY_TOOLS = [
  'posts',
  'insights',
  'experiments',
  'persona_media',
  'personas',
  'persona_personality',
  'persona_memory',
  'accounts',
  'tool_config',
  'schedules',
  'scripts',
  'live',
  'commerce',
  'skills',
];

const DESTRUCTIVE_TOOLS = [
  'personas_write',
  'persona_personality_write',
  'persona_memory_write',
  'accounts_write',
  'schedules_write',
  'tool_config_write',
  'scripts_write',
  'experiments_write',
  'publish_video',
  'live_write',
  'commerce_write',
];

describe('tool annotations over HTTP tools/list', () => {
  it('carries readOnly/destructive/openWorld hints for every tool', async () => {
    const handle: HttpTransportHandle = await serveHttpTransport(
      () => createPostEngineerMcpServer({} as unknown as PostEngineerClient, 'http'),
      { host: '127.0.0.1', port: 0, allowRemote: false, localToken: 'test-local-token' },
    );
    try {
      const client = new Client({ name: 'annotations-test', version: '1.0.0' });
      await client.connect(new StreamableHTTPClientTransport(new URL(handle.url), {
        requestInit: { headers: { authorization: 'Bearer test-local-token' } },
      }));
      try {
        const { tools } = await client.listTools();
        const byName = new Map(tools.map((t) => [t.name, t.annotations]));
        expect([...byName.keys()].sort()).toEqual([...READ_ONLY_TOOLS, ...DESTRUCTIVE_TOOLS].sort());
        for (const name of READ_ONLY_TOOLS) {
          expect(byName.get(name), `tool ${name}`).toMatchObject({
            readOnlyHint: true,
            destructiveHint: false,
          });
        }
        for (const name of DESTRUCTIVE_TOOLS) {
          expect(byName.get(name), `tool ${name}`).toMatchObject({
            readOnlyHint: false,
            destructiveHint: true,
          });
        }
        for (const tool of tools) {
          expect(typeof tool.annotations?.openWorldHint, `tool ${tool.name} openWorldHint`).toBe('boolean');
          expect(typeof tool.annotations?.readOnlyHint, `tool ${tool.name} readOnlyHint`).toBe('boolean');
          expect(tool.annotations?.title, `tool ${tool.name} title`).toEqual(expect.any(String));
          expect((tool.annotations?.title ?? '').length, `tool ${tool.name} title length`).toBeGreaterThan(0);
        }
      } finally {
        await client.close();
      }
    } finally {
      await handle.close();
    }
  });

  it('annotates the same tools on the stdio server, whose extra actions read local files', async () => {
    const server = createPostEngineerMcpServer({} as unknown as PostEngineerClient, 'stdio');
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'annotations-stdio-test', version: '1.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const { tools } = await client.listTools();
      const byName = new Map(tools.map((t) => [t.name, t.annotations]));
      expect(byName.get('publish_video')).toMatchObject({ readOnlyHint: false, destructiveHint: true });
      expect(byName.get('personas')).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      expect(byName.get('personas_write')).toMatchObject({ readOnlyHint: false, destructiveHint: true });
      expect(byName.get('persona_media')).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    } finally {
      await client.close();
    }
  });
});
