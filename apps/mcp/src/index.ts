#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { PostEngineerClient } from './client.js';
import { requireApiKey } from './require-api-key.js';
import { registerAccountTools } from './intent-accounts.js';
import { registerContentTools } from './intent-content.js';
import { registerExperimentTools } from './intent-experiments.js';
import { registerPipelineTools } from './intent-pipeline.js';
import { registerLibraryTools } from './intent-library.js';
import { registerScriptTools } from './intent-scripts.js';
import { registerPersonaMediaTools, registerPersonaTools } from './intent-personas.js';
import { registerPersonaPersonalityTools } from './intent-persona-personality.js';
import { registerPersonaMemoryTools } from './intent-persona-memory.js';
import { registerToolConfigTools } from './intent-tool-config.js';
import { registerLiveTools } from './intent-live.js';
import { parseHttpTransportOptions, serveHttpTransport } from './http-transport.js';
import { parseHttpAuthOptions } from './http-auth.js';
import { SERVER_INSTRUCTIONS } from './server-instructions.js';
import { formatPromptCatalog, registerPromptTools, type McpTransportKind } from './tools-prompts.js';
import { listPrompts } from './client-prompts.js';

const { default: pkg } = await import('../package.json', { with: { type: 'json' } });

export { PostEngineerClient };
export { handleMcpWebRequest } from './http-web.js';

const PROMPT_CATALOG_CACHE_MAX_ENTRIES = 256;
export const PROMPT_CATALOG_TTL_MS = 5 * 60 * 1000;

interface CachedCatalog {
  text: Promise<string>;
  loadedAt: number;
}

const catalogByCaller = new Map<string, CachedCatalog>();
const catalogByClient = new WeakMap<object, CachedCatalog>();

async function fetchPromptCatalog(client: PostEngineerClient): Promise<string> {
  try {
    return formatPromptCatalog(await listPrompts(client));
  } catch (error) {
    console.error('Failed to load prompt catalog:', error);
    return '';
  }
}

function isFresh(entry: CachedCatalog | undefined, now: number): entry is CachedCatalog {
  return entry !== undefined && now - entry.loadedAt < PROMPT_CATALOG_TTL_MS;
}

function loadPromptCatalog(client: PostEngineerClient, callerKey?: string): Promise<string> {
  const now = Date.now();
  if (callerKey === undefined) {
    const cached = catalogByClient.get(client);
    if (isFresh(cached, now)) return cached.text;
    const pending = fetchPromptCatalog(client);
    catalogByClient.set(client, { text: pending, loadedAt: now });
    return pending;
  }
  const cacheKey = `${client.baseUrl}|${callerKey}`;
  const cached = catalogByCaller.get(cacheKey);
  catalogByCaller.delete(cacheKey);
  if (isFresh(cached, now)) {
    catalogByCaller.set(cacheKey, cached);
    return cached.text;
  }
  const pending = fetchPromptCatalog(client);
  catalogByCaller.set(cacheKey, { text: pending, loadedAt: now });
  if (catalogByCaller.size > PROMPT_CATALOG_CACHE_MAX_ENTRIES) {
    const oldestCaller = catalogByCaller.keys().next().value;
    if (oldestCaller !== undefined) catalogByCaller.delete(oldestCaller);
  }
  return pending;
}

export async function createPostEngineerMcpServerWithCatalog(
  client?: PostEngineerClient,
  transport: McpTransportKind = 'stdio',
  callerKey?: string,
): Promise<McpServer> {
  const apiClient = client ?? new PostEngineerClient({ apiKey: requireApiKey() });
  const catalogText = await loadPromptCatalog(apiClient, callerKey);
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
  registerPersonaPersonalityTools(server, apiClient);
  registerPersonaMemoryTools(server, apiClient);
  registerAccountTools(server, apiClient, recipeSession);
  registerToolConfigTools(server, apiClient);
  registerLiveTools(server, apiClient);
  registerLibraryTools(server, apiClient);
  registerScriptTools(server, apiClient);
  registerContentTools(server, apiClient, remote);
  registerExperimentTools(server, apiClient);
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
        createPostEngineerMcpServerWithCatalog(
          new PostEngineerClient({ apiKey: auth?.bearer ?? apiKey, suppressVersionHeader: true }),
          'http',
          auth?.sub ?? 'api-key',
        ),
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
