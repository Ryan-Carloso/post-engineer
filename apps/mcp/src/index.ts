#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { PostEngineerClient } from './client.js';
import { requireApiKey } from './require-api-key.js';
import { registerAccountTools } from './intent-accounts.js';
import { registerContentTools } from './intent-content.js';
import { registerPipelineTools } from './intent-pipeline.js';
import { registerLibraryTools } from './intent-library.js';
import { registerScriptTools } from './intent-scripts.js';
import { registerPersonaMediaTools, registerPersonaTools } from './intent-personas.js';
import { registerPersonaBibleTools } from './intent-persona-bible.js';
import { registerPersonaMemoryTools } from './intent-persona-memory.js';
import { registerToolConfigTools } from './intent-tool-config.js';
import { parseHttpTransportOptions, serveHttpTransport } from './http-transport.js';
import { parseHttpAuthOptions } from './http-auth.js';
import { SERVER_INSTRUCTIONS } from './server-instructions.js';
import { registerPromptTools, type McpTransportKind } from './tools-prompts.js';

const { default: pkg } = await import('../package.json', { with: { type: 'json' } });

export { PostEngineerClient };
export { handleMcpWebRequest } from './http-web.js';

/**
 * Builds the server without any network call: a client that cannot reach the API
 * still gets `initialize` and `tools/list` at once.
 */
export function createPostEngineerMcpServer(
  client?: PostEngineerClient,
  transport: McpTransportKind = 'stdio',
): McpServer {
  const apiClient = client ?? new PostEngineerClient({ apiKey: requireApiKey() });
  const server = new McpServer(
    {
      name: 'post-engineer-mcp',
      version: pkg.version,
    },
    { instructions: SERVER_INSTRUCTIONS },
  );
  const remote = transport === 'http';
  const recipeSession = registerPromptTools(server, apiClient, transport);

  registerPersonaTools(server, apiClient, recipeSession, remote);
  registerPersonaMediaTools(server, apiClient);
  registerPersonaBibleTools(server, apiClient);
  registerPersonaMemoryTools(server, apiClient);
  registerAccountTools(server, apiClient, recipeSession);
  registerToolConfigTools(server, apiClient);
  registerLibraryTools(server, apiClient);
  registerScriptTools(server, apiClient);
  registerContentTools(server, apiClient, remote);
  registerPipelineTools(server, apiClient);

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

export async function main(): Promise<void> {
  const httpOptions = parseHttpTransportOptions(process.argv.slice(2), process.env);
  if (httpOptions !== null) {
    const authOptions = parseHttpAuthOptions(process.env);
    const apiKey = authOptions !== null ? process.env.POST_ENGINEER_API_KEY : requireApiKey();
    await serveHttpTransport(
      (auth) =>
        createPostEngineerMcpServer(
          new PostEngineerClient({ apiKey: auth?.bearer ?? apiKey, suppressVersionHeader: true }),
          'http',
        ),
      httpOptions,
      authOptions,
    );
    return;
  }
  const server = createPostEngineerMcpServer(new PostEngineerClient({ apiKey: requireApiKey() }));
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (isMainModule()) {
  main().catch((err) => {
    console.error('Fatal MCP Server error:', err);
    process.exit(1);
  });
}
