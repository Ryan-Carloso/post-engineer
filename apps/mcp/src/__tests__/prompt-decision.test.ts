import { describe, expect, it, vi } from 'vitest';
import type { PostEngineerClient } from '../client.js';
import { NEXT_SCRIPT_TAKEN, handleCreateScript } from '../tools-video-scripts.js';
import { handlePublishExisting } from '../tools-publish-existing.js';
import type { McpToolResponse } from '../tools-call.js';

const VERSION_ID = '44444444-4444-4444-8444-444444444444';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const SCENE = { outfit: { top: 'white shirt' }, lighting: 'soft_daylight' as const, framing: 'waist_up' as const };
const SOURCES = [{ url: 'https://example.com/study', title: 'Study', excerpt: 'adults who slept seven hours reported' }];
const CATALOG = {
  success: true,
  prompts: [
    { slug: 'daily-news', title: 'Daily news', description: 'News.', source: 'own', visibility: 'public', verified: false },
    { slug: 'place-story', title: 'Place', description: 'A place.', source: 'own', visibility: 'public', verified: false },
  ],
};

function textOf(response: McpToolResponse): string {
  const block = response.content[0];
  return block !== undefined && 'text' in block ? String(block.text) : '';
}

function scriptClient(catalogFails = false): { client: PostEngineerClient; request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(async (path: string) => {
    if (path === '/api/prompts') {
      if (catalogFails) throw new Error('catalog down');
      return CATALOG;
    }
    if (path === '/api/scripts') {
      return { success: true, script: { id: '11111111-1111-4111-8111-111111111111', personaId: PERSONA_ID, promptVersionId: VERSION_ID, title: 't', hook: 'h', body: 'b', scene: SCENE, sources: SOURCES, sourcesVerifiedAt: '2026-11-29T00:00:00.000Z', status: 'draft', reviewNote: null, createdAt: '2026-11-29T00:00:00.000Z', reviewedAt: null, claimedAt: null } };
    }
    throw new Error(`unexpected ${path}`);
  });
  const client = {
    request,
    getHeaders: () => ({}),
    listPersonas: vi.fn(async () => ({ personas: [{ id: PERSONA_ID, name: 'Maria' }] })),
  } as unknown as PostEngineerClient;
  return { client, request };
}

function scriptArgs(overrides: Record<string, unknown> = {}): never {
  return {
    persona: 'Maria',
    title: 't',
    hook: 'h',
    body: 'b',
    scene: SCENE,
    sources: SOURCES,
    ...overrides,
  } as never;
}

describe('scripts create prompt decision', () => {
  it('does not gate a script that names neither: writing without a prompt is assumed', async () => {
    const { client } = scriptClient();
    const result = await handleCreateScript(client, scriptArgs());
    expect(textOf(result)).not.toContain('make an explicit prompt decision');
  });

  it('rejects both promptVersionId and noPrompt', async () => {
    const { client } = scriptClient();
    const result = await handleCreateScript(client, scriptArgs({ promptVersionId: VERSION_ID, noPrompt: true }));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('both promptVersionId and noPrompt');
    expect(textOf(result)).toContain('or neither');
    expect(textOf(result)).not.toContain('Pass exactly one');
  });

  it('falls back to prompts list guidance when listing slugs fails, without masking the gate', async () => {
    const { client } = scriptClient(true);
    const result = await handleCreateScript(client, scriptArgs({ promptVersionId: VERSION_ID, noPrompt: true }));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Run prompts (action: list)');
    expect(textOf(result)).toContain('both promptVersionId and noPrompt');
  });

  it('accepts promptVersionId and never sends noPrompt to the API', async () => {
    const { client, request } = scriptClient();
    const result = await handleCreateScript(client, scriptArgs({ promptVersionId: VERSION_ID }));
    expect(result.isError).toBeFalsy();
    const call = request.mock.calls.find(([path]) => path === '/api/scripts');
    const body = JSON.parse(String((call?.[1] as { body: string }).body)) as Record<string, unknown>;
    expect(body.promptVersionId).toBe(VERSION_ID);
    expect(body).not.toHaveProperty('noPrompt');
  });
});

function publishClient(catalogFails = false): PostEngineerClient {
  const request = vi.fn(async (path: string) => {
    if (path === '/api/prompts') {
      if (catalogFails) throw new Error('catalog down');
      return CATALOG;
    }
    throw new Error(`unexpected ${path}`);
  });
  return {
    request,
    getHeaders: () => ({}),
    listSocialAccounts: vi.fn(async () => ({ accounts: [{ provider: 'youtube', channelId: 'UC1', channelName: 'Maria Cooks' }] })),
    listPersonas: vi.fn(async () => ({ personas: [] })),
  } as unknown as PostEngineerClient;
}

function publishArgs(overrides: Record<string, unknown> = {}): never {
  return {
    mediaKind: 'upload',
    uploadId: VERSION_ID,
    accounts: ['UC1'],
    personaId: PERSONA_ID,
    title: 'T',
    description: 'D',
    firstComment: 'First!',
    mode: 'scheduled',
    publishAt: '2026-12-01T20:00:00',
    timezone: 'UTC',
    ...overrides,
  } as never;
}

describe('the taken-script guidance names the tool that releases it now', () => {
  it('points at scripts_write, not the read-only scripts tool', () => {
    expect(NEXT_SCRIPT_TAKEN).toContain('scripts_write (action: release, id, note)');
    expect(NEXT_SCRIPT_TAKEN).not.toContain('call scripts (action: release');
  });
});

describe('publish_existing prompt decision', () => {
  it('does not gate a scheduled post that names neither: it is recorded as noPrompt', async () => {
    const result = await handlePublishExisting(publishClient(), publishArgs());
    expect(textOf(result)).not.toContain('make an explicit prompt decision');
  });

  it('rejects scheduled with both', async () => {
    const result = await handlePublishExisting(publishClient(), publishArgs({ promptVersionId: VERSION_ID, noPrompt: true }));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('both promptVersionId and noPrompt');
  });

  it('rejects asap with a promptVersionId, because asap records no prompt', async () => {
    const result = await handlePublishExisting(publishClient(), publishArgs({ mode: 'asap', publishAt: undefined, promptVersionId: VERSION_ID }));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('mode asap has no prompt to record');
    expect(textOf(result)).toContain('Remove promptVersionId (mode asap records no prompt), or switch to mode scheduled.');
    expect(textOf(result)).not.toContain('Pass promptVersionId');
  });

  it('explains that asap cannot use a prompt version when both decision fields are supplied', async () => {
    const result = await handlePublishExisting(
      publishClient(),
      publishArgs({ mode: 'asap', publishAt: undefined, promptVersionId: VERSION_ID, noPrompt: true }),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('promptVersionId only applies to scheduled posts; mode asap has no prompt to record');
  });

  it('publishes asap without asking the caller to declare noPrompt', async () => {
    const result = await handlePublishExisting(publishClient(), publishArgs({ mode: 'asap', publishAt: undefined }));
    expect(textOf(result)).not.toContain('make an explicit prompt decision');
  });

  it('falls back to prompts list guidance when listing slugs fails', async () => {
    const result = await handlePublishExisting(publishClient(true), publishArgs({ promptVersionId: VERSION_ID, noPrompt: true }));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Run prompts (action: list)');
  });
});
