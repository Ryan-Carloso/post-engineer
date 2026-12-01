#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { PostEngineerClient } from './client.js';
import { requireApiKey } from './require-api-key.js';
import { registerAccountTools } from './intent-accounts.js';
import { registerContentTools } from './intent-content.js';
import { registerLibraryTools } from './intent-library.js';
import { registerScriptTools } from './intent-scripts.js';
import { registerPersonaMediaTools, registerPersonaTools } from './intent-personas.js';
import { registerToolConfigTools } from './intent-tool-config.js';
import { parseHttpTransportOptions, serveHttpTransport } from './http-transport.js';
import { parseHttpAuthOptions } from './http-auth.js';
import { SERVER_INSTRUCTIONS, formatPromptCatalog, registerPromptTools, type McpTransportKind } from './tools-prompts.js';
import { listPrompts } from './client-prompts.js';

const { default: pkg } = await import('../package.json', { with: { type: 'json' } });

export { PostEngineerClient };
export { handleMcpWebRequest } from './http-web.js';

export async function createPostEngineerMcpServer(client?: PostEngineerClient, transport: McpTransportKind = 'stdio'): Promise<McpServer> {
  const apiClient = client ?? new PostEngineerClient({ apiKey: requireApiKey() });
  let catalogText: string | undefined;
  try {
    catalogText = formatPromptCatalog(await listPrompts(apiClient));
  } catch (error) {
    console.error('Failed to load prompt catalog:', error);
  }
  const server = new McpServer(
    {
      name: 'post-engineer-mcp',
      version: pkg.version,
    },
    { instructions: SERVER_INSTRUCTIONS },
  );
  const remote = transport === 'http';
  const recipeSession = registerPromptTools(server, apiClient, transport, catalogText);

  registerPersonaTools(server, apiClient, recipeSession, remote);
  registerPersonaMediaTools(server, apiClient);
  registerAccountTools(server, apiClient, recipeSession);
  registerToolConfigTools(server, apiClient);
  registerLibraryTools(server, apiClient);
  registerScriptTools(server, apiClient);
  registerContentTools(server, apiClient, remote);

  return server;
}

export function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

export async function main() {
  const httpOptions = parseHttpTransportOptions(process.argv.slice(2), process.env);
  if (httpOptions !== null) {
    const authOptions = parseHttpAuthOptions(process.env);
    const apiKey = authOptions !== null ? process.env.POST_ENGINEER_API_KEY : requireApiKey();
    await serveHttpTransport(
      (auth) => createPostEngineerMcpServer(new PostEngineerClient({ apiKey: auth?.bearer ?? apiKey, suppressVersionHeader: true }), 'http'),
      httpOptions,
      authOptions,
    );
    return;
  }
  const server = await createPostEngineerMcpServer(new PostEngineerClient({ apiKey: requireApiKey() }));
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (isMainModule()) {
  main().catch((err) => {
    console.error('Fatal MCP Server error:', err);
    process.exit(1);
  });
}
