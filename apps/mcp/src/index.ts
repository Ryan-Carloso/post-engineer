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
import { registerLibraryTools } from './intent-library.js';
import { registerScriptTools } from './intent-scripts.js';
import { registerPersonaMediaTools, registerPersonaTools } from './intent-personas.js';
import { registerPersonaPersonalityTools } from './intent-persona-personality.js';
import { registerPersonaMemoryTools } from './intent-persona-memory.js';
import { registerToolConfigTools } from './intent-tool-config.js';
import { registerLiveTools } from './intent-live.js';
import { registerCommerceTools } from './intent-commerce.js';
import { parseHttpTransportOptions, serveHttpTransport } from './http-transport.js';
import { parseHttpAuthOptions } from './http-auth.js';
import { SERVER_INSTRUCTIONS } from './server-instructions.js';
import { registerOfficialSkillResources } from './official-skills.js';
import { registerSkillTools } from './tools-skills.js';
import { executeSkillsCommand, parseSkillsCommand } from './skills-cli.js';
import { instrumentMcpAnalytics, shutdownMcpAnalytics } from './posthog-analytics.js';
import type { McpTransportKind } from './prompt-decision.js';

const { default: pkg } = await import('../package.json', { with: { type: 'json' } });

export { PostEngineerClient };
export { handleMcpWebRequest } from './http-web.js';
export { instrumentMcpAnalytics } from './posthog-analytics.js';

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
  registerOfficialSkillResources(server);
  registerSkillTools(server);
  registerPersonaTools(server, apiClient, remote);
  registerPersonaMediaTools(server, apiClient);
  registerPersonaPersonalityTools(server, apiClient);
  registerPersonaMemoryTools(server, apiClient);
  registerAccountTools(server, apiClient);
  registerToolConfigTools(server, apiClient);
  registerLiveTools(server, apiClient);
  registerCommerceTools(server, apiClient);
  registerLibraryTools(server, apiClient);
  registerScriptTools(server, apiClient, remote);
  registerContentTools(server, apiClient, remote);
  registerExperimentTools(server, apiClient);
  void instrumentMcpAnalytics(server);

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
  const skillsCommand = parseSkillsCommand(process.argv.slice(2), process.env);
  if (skillsCommand !== null) {
    process.stdout.write(await executeSkillsCommand(skillsCommand));
    return;
  }
  const httpOptions = parseHttpTransportOptions(process.argv.slice(2), process.env);
  if (httpOptions !== null) {
    const authOptions = parseHttpAuthOptions(process.env);
    const apiKey = authOptions !== null ? process.env.POST_ENGINEER_API_KEY : requireApiKey();
    await serveHttpTransport(
      async (auth) => {
        const server = createPostEngineerMcpServer(
          new PostEngineerClient({ apiKey: auth?.bearer ?? apiKey, suppressVersionHeader: true }),
          'http',
        );
        await instrumentMcpAnalytics(server);
        return server;
      },
      httpOptions,
      authOptions,
    );
    return;
  }
  const server = createPostEngineerMcpServer(new PostEngineerClient({ apiKey: requireApiKey() }));
  const transport = new StdioServerTransport();
  const shutdown = (): void => {
    void shutdownMcpAnalytics().finally(() => process.exit(0));
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  process.stdin.once('end', shutdown);
  await instrumentMcpAnalytics(server);
  await server.connect(transport);
}

if (isMainModule()) {
  main().catch((err) => {
    console.error('Fatal MCP Server error:', err);
    process.exit(1);
  });
}
