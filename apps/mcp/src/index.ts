#!/usr/bin/env node
import { createHmac, randomBytes } from 'node:crypto';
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

const PROMPT_CATALOG_CACHE_MAX_ENTRIES = 256;
const promptCatalogCacheKey = randomBytes(32);
const catalogByCredential = new Map<string, Promise<string>>();
const catalogByClient = new WeakMap<object, Promise<string>>();

async function fetchPromptCatalog(client: PostEngineerClient): Promise<string> {
  try {
    return formatPromptCatalog(await listPrompts(client));
  } catch (error) {
    console.error('Failed to load prompt catalog:', error);
    return '';
  }
}

function loadPromptCatalog(client: PostEngineerClient): Promise<string> {
  const authorization = client.getHeaders(false).Authorization;
  if (authorization === undefined) {
    const cached = catalogByClient.get(client);
    if (cached !== undefined) return cached;
    const pending = fetchPromptCatalog(client);
    catalogByClient.set(client, pending);
    return pending;
  }
  const credential = createHmac('sha256', promptCatalogCacheKey).update(`${client.baseUrl}|${authorization}`).digest('hex');
  const cached = catalogByCredential.get(credential);
  if (cached !== undefined) {
    catalogByCredential.delete(credential);
    catalogByCredential.set(credential, cached);
    return cached;
  }
  const pending = fetchPromptCatalog(client);
  catalogByCredential.set(credential, pending);
  if (catalogByCredential.size > PROMPT_CATALOG_CACHE_MAX_ENTRIES) {
    const oldestCredential = catalogByCredential.keys().next().value;
    if (oldestCredential !== undefined) catalogByCredential.delete(oldestCredential);
  }
  return pending;
}

export async function createPostEngineerMcpServerWithCatalog(
  client?: PostEngineerClient,
  transport: McpTransportKind = 'stdio',
): Promise<McpServer> {
  const apiClient = client ?? new PostEngineerClient({ apiKey: requireApiKey() });
  const catalogText = await loadPromptCatalog(apiClient);
  return createPostEngineerMcpServer(apiClient, transport, catalogText === '' ? undefined : catalogText);
}

export function createPostEngineerMcpServer(
  client?: PostEngineerClient,
  transport: McpTransportKind = 'stdio',
  catalogText?: string,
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
      (auth) => createPostEngineerMcpServerWithCatalog(new PostEngineerClient({ apiKey: auth?.bearer ?? apiKey, suppressVersionHeader: true }), 'http'),
      httpOptions,
      authOptions,
    );
    return;
  }
  const server = await createPostEngineerMcpServerWithCatalog(new PostEngineerClient({ apiKey: requireApiKey() }));
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

if (isMainModule()) {
  main().catch((err) => {
    console.error('Fatal MCP Server error:', err);
    process.exit(1);
  });
}
