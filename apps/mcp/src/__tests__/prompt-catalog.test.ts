import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import { PostEngineerClient } from '../client.js';
import { PROMPT_CATALOG_MAX_ENTRIES, formatPromptCatalog } from '../tools-prompts.js';

const BASE_URL = 'https://api.example.test';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function promptEntry(index: number): Record<string, unknown> {
  return { slug: `prompt-${index}`, title: `Prompt ${index}`, description: `Description ${index}.`, source: 'own', visibility: 'public', verified: false };
}

async function withClient(fetchImpl: (url: string) => Promise<Response>, run: (mcp: Client) => Promise<void>): Promise<void> {
  vi.stubGlobal('fetch', vi.fn(fetchImpl));
  const server = await createPostEngineerMcpServer(new PostEngineerClient({ apiKey: 'pe_test', baseUrl: BASE_URL }));
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const mcp = new Client({ name: 'test-client', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), mcp.connect(clientTransport)]);
  try {
    await run(mcp);
  } finally {
    await mcp.close();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('prompt catalog in the prompts tool description', () => {
  it('caps the catalog by entries and states the truncation', () => {
    const text = formatPromptCatalog(Array.from({ length: PROMPT_CATALOG_MAX_ENTRIES + 5 }, (_, index) => ({ slug: `p${index}`, description: `d${index}` })));
    expect(text).toContain('p0: d0');
    expect(text).not.toContain(`p${PROMPT_CATALOG_MAX_ENTRIES}:`);
    expect(text).toContain('Catalog truncated');
  });

  it('appends slug and description lines at startup', async () => {
    await withClient(
      async () => json(200, { success: true, prompts: [promptEntry(1), promptEntry(2)] }),
      async (mcp) => {
        const { tools } = await mcp.listTools();
        const prompts = tools.find((tool) => tool.name === 'prompts');
        expect(prompts?.description).toContain('prompt-1: Description 1.');
        expect(prompts?.description).toContain('prompt-2: Description 2.');
      },
    );
  });

  it('logs the fetch failure with its cause and still registers the tool without the catalog', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await withClient(
      async () => json(500, { success: false, error: 'catalog boom' }),
      async (mcp) => {
        const { tools } = await mcp.listTools();
        const prompts = tools.find((tool) => tool.name === 'prompts');
        expect(prompts).toBeDefined();
        expect(prompts?.description).not.toContain('Available prompts:');
      },
    );
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0]?.[0]).toBe('Failed to load prompt catalog:');
    expect(String(errorSpy.mock.calls[0]?.[1])).toContain('catalog boom');
  });

  it('does not advertise the MCP prompts capability', async () => {
    await withClient(
      async () => json(200, { success: true, prompts: [promptEntry(1)] }),
      async (mcp) => {
        await expect(mcp.listPrompts()).rejects.toThrow();
      },
    );
  });
});
