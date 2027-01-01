import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import {
  claimVideoScript,
  createVideoScript,
  deleteVideoScript,
  getVideoScript,
  listVideoScripts,
  releaseVideoScript,
} from '../client-video-scripts.js';
import {
  CreateScriptShape,
  NEXT_SCRIPT_TAKEN,
  NO_SCRIPT_WAITING,
  handleCreateScript,
  handleDeleteScript,
  handleListScripts,
  handleNextScript,
  handleReleaseScript,
} from '../tools-video-scripts.js';
import { PostEngineerClient } from '../client.js';
import type { McpToolResponse } from '../tools-call.js';

const HEADERS = { Authorization: 'Bearer test-token' };
const PERSONA = '0b7c2c55-4a3e-4c55-9d7e-1f2a3b4c5d6e';
const SCRIPT_ID = '11111111-1111-4111-8111-111111111111';
const SCENE = { outfit: { top: 'white linen shirt' }, lighting: 'soft_daylight' as const, framing: 'waist_up' as const };
const SOURCES = [{ url: 'https://example.com/study', title: 'Sleep study', excerpt: 'adults who slept seven hours reported' }];

const SCRIPT = {
  id: SCRIPT_ID,
  personaId: PERSONA,
  promptVersionId: null,
  title: 'Morning routine',
  hook: 'Nobody tells you this',
  body: 'Scene 1: kitchen.',
  scene: SCENE,
  sources: SOURCES,
  sourcesVerifiedAt: '2026-11-29T00:00:00.000Z',
  status: 'ready',
  releaseNote: null,
  createdAt: '2026-11-29T00:00:00.000Z',
  claimedAt: null,
};

function fakeClient(request: ReturnType<typeof vi.fn>, personas: unknown[] = []): PostEngineerClient {
  return {
    request,
    getHeaders: vi.fn().mockReturnValue(HEADERS),
    listPersonas: vi.fn().mockResolvedValue({ success: true, personas }),
  } as unknown as PostEngineerClient;
}

function textOf(response: McpToolResponse): string {
  const block = response.content[0];
  if (!block || block.type !== 'text') throw new Error('expected a text content block');
  return block.text;
}

describe('video script client', () => {
  it('posts a new script to /api/scripts', async () => {
    const request = vi.fn().mockResolvedValue({ success: true, script: SCRIPT });
    const body = { personaId: PERSONA, title: 't', hook: 'h', body: 'b', scene: SCENE, sources: SOURCES };
    await createVideoScript(fakeClient(request), body);
    expect(request).toHaveBeenCalledWith(
      '/api/scripts',
      { method: 'POST', headers: HEADERS, body: JSON.stringify(body) },
      'create script',
    );
  });

  it('lists with the status and persona filters in the query, and without a query when unfiltered', async () => {
    const request = vi.fn().mockResolvedValue({ success: true, scripts: [], truncated: false });
    await listVideoScripts(fakeClient(request), { status: 'ready', personaId: PERSONA });
    await listVideoScripts(fakeClient(request), {});
    expect(request.mock.calls[0]?.[0]).toBe(`/api/scripts?status=ready&personaId=${PERSONA}`);
    expect(request.mock.calls[1]?.[0]).toBe('/api/scripts');
  });

  it('encodes the id in the get and release paths', async () => {
    const request = vi.fn().mockResolvedValueOnce({ success: true, script: { ...SCRIPT, imagePrompt: null } });
    request.mockResolvedValue({ success: true, script: SCRIPT });
    await getVideoScript(fakeClient(request), 'a/b');
    await releaseVideoScript(fakeClient(request), 'a/b', undefined);
    expect(request.mock.calls.map((call) => call[0])).toEqual([
      '/api/scripts/a%2Fb',
      '/api/scripts/a%2Fb/release',
    ]);
    expect(request.mock.calls[1]?.[1]).toMatchObject({ method: 'POST', body: '{}' });
  });

  it('claims with the persona when one is given and an empty body otherwise', async () => {
    const request = vi.fn().mockResolvedValue({ success: true, script: null });
    await claimVideoScript(fakeClient(request), PERSONA);
    await claimVideoScript(fakeClient(request), undefined);
    expect(request.mock.calls[0]).toEqual([
      '/api/scripts/claim',
      { method: 'POST', headers: HEADERS, body: JSON.stringify({ personaId: PERSONA }) },
      'claim script',
    ]);
    expect(request.mock.calls[1]?.[1]).toMatchObject({ body: '{}' });
  });

  it('rejects a malformed claim response', async () => {
    const request = vi.fn().mockResolvedValue({ success: true });
    await expect(claimVideoScript(fakeClient(request), undefined)).rejects.toThrow(/Malformed response from POST \/api\/scripts\/claim/);
  });
});

describe('scripts tool handlers', () => {
  it('create resolves the persona by name and says the script is queued', async () => {
    const request = vi.fn().mockResolvedValue({ success: true, script: SCRIPT });
    const client = fakeClient(request, [{ id: PERSONA, name: 'Maria' }]);
    const response = await handleCreateScript(client, { persona: 'maria', title: 't', hook: 'h', body: 'b', scene: SCENE, sources: SOURCES, noPrompt: true });
    expect(response.isError).toBeUndefined();
    expect(JSON.parse(String(request.mock.calls[0]?.[1]?.body))).toEqual({
      personaId: PERSONA,
      title: 't',
      hook: 'h',
      body: 'b',
      scene: SCENE,
      sources: SOURCES,
    });
    expect(textOf(response)).toContain('Script saved with its sources checked. It is queued for the next video');
  });

  it('create stops before any request when the persona name is unknown', async () => {
    const request = vi.fn();
    const response = await handleCreateScript(fakeClient(request, []), {
      persona: 'nobody',
      title: 't',
      hook: 'h',
      body: 'b',
      scene: SCENE,
      sources: SOURCES,
      noPrompt: true,
    });
    expect(response.isError).toBe(true);
    expect(request).not.toHaveBeenCalled();
  });

  it('list passes the status filter', async () => {
    const request = vi.fn().mockResolvedValue({ success: true, scripts: [SCRIPT], truncated: false });
    await handleListScripts(fakeClient(request), { status: 'ready' });
    expect(request.mock.calls[0]?.[0]).toBe('/api/scripts?status=ready');
  });

  it('next tells the agent it owns the script and how to give it back', async () => {
    const request = vi.fn().mockResolvedValue({
      success: true,
      script: { ...SCRIPT, status: 'in_production', imagePrompt: 'Edit the reference photo.' },
    });
    const response = await handleNextScript(fakeClient(request), {});
    expect(textOf(response).startsWith(NEXT_SCRIPT_TAKEN)).toBe(true);
    expect(textOf(response)).toContain('Edit the reference photo.');
  });

  it('next says nothing was taken when no script waits', async () => {
    const request = vi.fn().mockResolvedValue({ success: true, script: null });
    const response = await handleNextScript(fakeClient(request), {});
    expect(textOf(response).startsWith(NO_SCRIPT_WAITING)).toBe(true);
    expect(response.isError).toBeUndefined();
  });

  it('delete removes the script by its encoded id and says so', async () => {
    const request = vi.fn().mockResolvedValue({ success: true });
    await deleteVideoScript(fakeClient(request), 'a/b');
    expect(request).toHaveBeenCalledWith('/api/scripts/a%2Fb', { method: 'DELETE', headers: HEADERS }, 'delete script');
    expect(textOf(await handleDeleteScript(fakeClient(request), { id: SCRIPT_ID }))).toContain('Script deleted for good');
  });

  it('delete surfaces a script in use as an error', async () => {
    const request = vi.fn().mockRejectedValue(new Error('A post uses this script, so it stays.'));
    const response = await handleDeleteScript(fakeClient(request), { id: SCRIPT_ID });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('Error in scripts_write · delete: A post uses this script');
  });

  it('release surfaces a state conflict as an error', async () => {
    const request = vi.fn().mockRejectedValue(new Error('The script is ready, so this change is not allowed.'));
    const response = await handleReleaseScript(fakeClient(request), { id: SCRIPT_ID, note: 'wrong persona' });
    expect(response.isError).toBe(true);
    expect(textOf(response)).toContain('Error in scripts_write · release: The script is ready');
  });
});

describe('scripts create source shape', () => {
  it('rejects an unknown field inside a source, like the shared contract', () => {
    const schema = z.object(CreateScriptShape).strict();
    const args = {
      persona: 'maria',
      title: 't',
      hook: 'h',
      body: 'b',
      scene: SCENE,
      sources: [{ url: 'https://example.com/study', title: 'Sleep study', excerpt: 'adults who slept seven hours reported', extra: 'x' }],
    };
    expect(schema.safeParse(args).success).toBe(false);
  });

  it('advertises a source URL without promising redirect handling', async () => {
    const api = new PostEngineerClient({ apiKey: 'pe_test', baseUrl: 'https://api.example.test' });
    const server = createPostEngineerMcpServer(api, 'stdio');
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 't', version: '0.0.0' });
    await Promise.all([server.connect(b), client.connect(a)]);
    try {
      const tool = (await client.listTools()).tools.find((candidate) => candidate.name === 'scripts_write');
      const schema = z
        .object({
          properties: z.object({
            sources: z.object({ items: z.object({ properties: z.object({ url: z.object({ description: z.string() }) }) }) }),
          }),
        })
        .parse(tool?.inputSchema);
      expect(schema.properties.sources.items.properties.url.description).toBe('The https URL of the page. Never a URL you did not open.');
    } finally {
      await client.close();
    }
  });
});
