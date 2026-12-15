#!/usr/bin/env node

import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const distDir = fileURLToPath(new URL('../dist/', import.meta.url));
if (!existsSync(`${distDir}index.js`)) {
  console.error('dist/ is missing or stale: run `pnpm build` in apps/mcp first.');
  process.exit(1);
}

const UNKNOWN_KEY = '__not_a_field_of_any_tool__';

const { createPostEngineerMcpServer } = await import(new URL('../dist/index.js', import.meta.url).href);
const { surfaceManifest } = await import(new URL('../dist/action-tool.js', import.meta.url).href);

const server = createPostEngineerMcpServer({}, 'stdio');
const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
const client = new Client({ name: 'surface-probe', version: '0.0.0' });
await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

try {
  const { tools } = await client.listTools();
  const probes = [];
  for (const tool of tools) {
    const actions = tool.inputSchema?.properties?.action?.enum ?? [];
    for (const action of actions) {
      const result = await client.callTool({ name: tool.name, arguments: { action, [UNKNOWN_KEY]: 'x' } });
      const block = result.content?.[0];
      probes.push({
        tool: tool.name,
        action,
        isError: result.isError === true,
        text: block?.type === 'text' ? block.text : '',
      });
    }
  }
  const manifest = surfaceManifest(server).map((tool) => ({
    name: tool.name,
    readOnly: tool.readOnly,
    actions: tool.actions.map((action) => ({ name: action.name, fields: action.fields, required: action.required })),
  }));
  process.stdout.write(`${JSON.stringify({ unknownKey: UNKNOWN_KEY, tools, probes, manifest })}\n`);
} finally {
  await client.close();
}
