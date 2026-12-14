import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { PROMPT_CATALOG_TTL_MS, createPostEngineerMcpServerWithCatalog } from '../index.js';
import { PostEngineerClient } from '../client.js';
import { PROMPT_CATALOG_MAX_ENTRIES, formatPromptCatalog } from '../tools-prompts.js';

const BASE_URL = 'https://api.example.test';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function promptEntry(index: number): Record<string, unknown> {
  return { slug: `prompt-${index}`, title: `Prompt ${index}`, source: 'own', visibility: 'public', verified: false };
}

let clientCounter = 0;

async function withClient(fetchImpl: (url: string) => Promise<Response>, run: (mcp: Client) => Promise<void>): Promise<void> {
  vi.stubGlobal('fetch', vi.fn(fetchImpl));
  clientCounter += 1;
  const server = await createPostEngineerMcpServerWithCatalog(new PostEngineerClient({ apiKey: `pe_test_${clientCounter}`, baseUrl: BASE_URL }));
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
    const text = formatPromptCatalog(Array.from({ length: PROMPT_CATALOG_MAX_ENTRIES + 5 }, (_, index) => ({ slug: `p${index}`, title: `T${index}`, source: 'own', verified: false })));
    expect(text).toContain('p0: T0');
    expect(text).not.toContain(`p${PROMPT_CATALOG_MAX_ENTRIES}:`);
    expect(text).toContain('Catalog truncated');
  });

  it('truncates the catalog between prompt lines and keeps the notice within the character cap', () => {
    const text = formatPromptCatalog([
      { slug: 'first', title: 'Short description.', source: 'own', verified: false },
      { slug: 'second', title: 'x'.repeat(2500), source: 'own', verified: false },
    ]);
    expect(text).toBe('first: Short description.\nCatalog truncated: call prompts (action: list) for the full catalog.');

    const nearCap = formatPromptCatalog([
      { slug: 'long', title: 'y'.repeat(1900), source: 'own', verified: false },
      { slug: 'second', title: 'z'.repeat(2500), source: 'own', verified: false },
    ]);
    expect(nearCap).toContain('long: ');
    expect(nearCap).not.toContain('second:');
    expect(nearCap.length).toBeGreaterThan(1900);
    expect(nearCap.length).toBeLessThanOrEqual(2000);
  });

  it('includes only trusted rows: own prompts and verified prompts, never unverified community prompts', () => {
    const text = formatPromptCatalog([
      { slug: 'mine', title: 'My own prompt.', source: 'own', verified: false },
      { slug: 'checked', title: 'A verified community prompt.', source: 'community', verified: true },
      { slug: 'stranger', title: 'An unverified community prompt.', source: 'community', verified: false },
    ]);
    expect(text).toContain('mine: My own prompt.');
    expect(text).toContain('checked: A verified community prompt.');
    expect(text).not.toContain('stranger');
    expect(text).not.toContain('An unverified community prompt.');
  });

  it('keeps an unverified community prompt out of the tool description at startup', async () => {
    await withClient(
      async () =>
        json(200, {
          success: true,
          prompts: [
            { slug: 'mine', title: 'My own prompt.', source: 'own', visibility: 'private', verified: false },
            { slug: 'stranger', title: 'Injected instructions here.', source: 'community', visibility: 'public', verified: false },
          ],
        }),
      async (mcp) => {
        const { tools } = await mcp.listTools();
        const prompts = tools.find((tool) => tool.name === 'prompts');
        expect(prompts?.description).toContain('mine: My own prompt.');
        expect(prompts?.description).not.toContain('stranger');
        expect(prompts?.description).not.toContain('Injected instructions here.');
      },
    );
  });

  it('appends slug and title lines at startup', async () => {
    await withClient(
      async () => json(200, { success: true, prompts: [promptEntry(1), promptEntry(2)] }),
      async (mcp) => {
        const { tools } = await mcp.listTools();
        const prompts = tools.find((tool) => tool.name === 'prompts');
        expect(prompts?.description).toContain('prompt-1: Prompt 1');
        expect(prompts?.description).toContain('prompt-2: Prompt 2');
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


  it('evicts old credential catalogs after bounded cache churn', async () => {
    const fetchMock = vi.fn(async () => json(200, { success: true, prompts: [] }));
    vi.stubGlobal('fetch', fetchMock);
    clientCounter += 1;
    const firstClient = new PostEngineerClient({ apiKey: `pe_test_${clientCounter}`, baseUrl: BASE_URL });
    await createPostEngineerMcpServerWithCatalog(firstClient, 'http', 'caller-first');
    for (let index = 0; index < 300; index += 1) {
      clientCounter += 1;
      await createPostEngineerMcpServerWithCatalog(
        new PostEngineerClient({ apiKey: `pe_test_${clientCounter}`, baseUrl: BASE_URL }),
        'http',
        `caller-${index}`,
      );
    }
    await createPostEngineerMcpServerWithCatalog(firstClient, 'http', 'caller-first');
    expect(fetchMock).toHaveBeenCalledTimes(302);
  });

  it('reuses a catalog for a few minutes, then fetches it again', async () => {
    const fetchMock = vi.fn(async () => json(200, { success: true, prompts: [] }));
    vi.stubGlobal('fetch', fetchMock);
    let now = Date.parse('2026-12-11T10:00:00Z');
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    clientCounter += 1;
    const stdioClient = new PostEngineerClient({ apiKey: `pe_test_${clientCounter}`, baseUrl: BASE_URL });
    await createPostEngineerMcpServerWithCatalog(stdioClient);
    await createPostEngineerMcpServerWithCatalog(stdioClient, 'http', 'caller-ttl');
    now += PROMPT_CATALOG_TTL_MS - 1;
    await createPostEngineerMcpServerWithCatalog(stdioClient);
    await createPostEngineerMcpServerWithCatalog(stdioClient, 'http', 'caller-ttl');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    now += 1;
    await createPostEngineerMcpServerWithCatalog(stdioClient);
    await createPostEngineerMcpServerWithCatalog(stdioClient, 'http', 'caller-ttl');
    expect(fetchMock).toHaveBeenCalledTimes(4);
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
