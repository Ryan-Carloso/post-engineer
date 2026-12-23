import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PostEngineerClient } from '../client.js';
import { NEXT_SCRIPT_TAKEN, handleCreateScript } from '../tools-video-scripts.js';
import { handlePublishExisting } from '../tools-publish-existing.js';
import type { McpToolResponse } from '../tools-call.js';
import { parseSkillMarkdown } from '../skill-files.js';
import { officialSkills } from '../official-skills.js';

const VERSION_ID = '44444444-4444-4444-8444-444444444444';
const PROMPT_REF = 'local:my-skill@sha256:0000000000000000000000000000000000000000000000000000000000000000';
const OFFICIAL_REF = officialSkills()[0]?.promptRef ?? 'missing';
const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const SCENE = { outfit: { top: 'white shirt' }, lighting: 'soft_daylight' as const, framing: 'waist_up' as const };
const SOURCES = [{ url: 'https://example.com/study', title: 'Study', excerpt: 'adults who slept seven hours reported' }];

function textOf(response: McpToolResponse): string {
  const block = response.content[0];
  return block !== undefined && 'text' in block ? String(block.text) : '';
}

function scriptClient(): { client: PostEngineerClient; request: ReturnType<typeof vi.fn> } {
  const request = vi.fn(async (path: string) => {
    if (path === '/api/scripts') {
      return { success: true, script: { id: '11111111-1111-4111-8111-111111111111', personaId: PERSONA_ID, promptVersionId: null, title: 't', hook: 'h', body: 'b', scene: SCENE, sources: SOURCES, sourcesVerifiedAt: '2026-11-29T00:00:00.000Z', status: 'ready', releaseNote: null, createdAt: '2026-11-29T00:00:00.000Z', claimedAt: null } };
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

function publishClient(): PostEngineerClient {
  const request = vi.fn(async () => {
    throw new Error('no API call expected before validation passes');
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

function localSkillFile(body: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'pe-skill-'));
  const file = join(dir, 'SKILL.md');
  writeFileSync(file, `---\nname: my-skill\ndescription: local test skill\n---\n\n${body}\n`);
  return file;
}

describe('scripts create prompt decision', () => {
  it('does not gate a script that names neither: writing without a skill is assumed', async () => {
    const { client } = scriptClient();
    const result = await handleCreateScript(client, scriptArgs());
    expect(textOf(result)).not.toContain('make an explicit prompt decision');
  });

  it('rejects promptRef together with noPrompt', async () => {
    const { client } = scriptClient();
    const result = await handleCreateScript(client, scriptArgs({ promptRef: PROMPT_REF, noPrompt: true }));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('both a prompt attribution and noPrompt were given');
    expect(textOf(result)).toContain('Pass promptRef from the skill metadata');
  });

  it('accepts promptRef and sends it to the API without noPrompt', async () => {
    const { client, request } = scriptClient();
    const result = await handleCreateScript(client, scriptArgs({ promptRef: PROMPT_REF }));
    expect(result.isError).toBeFalsy();
    const call = request.mock.calls.find(([path]) => path === '/api/scripts');
    const body = JSON.parse(String((call?.[1] as { body: string }).body)) as Record<string, unknown>;
    expect(body.promptRef).toBe(PROMPT_REF);
    expect(body).not.toHaveProperty('noPrompt');
  });

  it('hashes a local SKILL.md at use time and freezes its promptRef', async () => {
    const file = localSkillFile('Write three concrete lessons.');
    const expected = parseSkillMarkdown(
      `---\nname: my-skill\ndescription: local test skill\n---\n\nWrite three concrete lessons.\n`,
      'my-skill',
    ).promptRef;
    const { client, request } = scriptClient();
    const result = await handleCreateScript(client, scriptArgs({ skillPath: file }));
    expect(result.isError).toBeFalsy();
    const call = request.mock.calls.find(([path]) => path === '/api/scripts');
    const body = JSON.parse(String((call?.[1] as { body: string }).body)) as Record<string, unknown>;
    expect(body.promptRef).toBe(expected);
    expect(body.promptVersionId).toBeUndefined();
  });

  it('rejects skillPath combined with promptRef', async () => {
    const file = localSkillFile('body');
    const { client } = scriptClient();
    const result = await handleCreateScript(client, scriptArgs({ skillPath: file, promptRef: PROMPT_REF }));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('skillPath cannot be combined with promptRef or promptVersionId');
  });

  it('accepts the legacy promptVersionId alone', async () => {
    const { client, request } = scriptClient();
    const result = await handleCreateScript(client, scriptArgs({ promptVersionId: VERSION_ID }));
    expect(result.isError).toBeFalsy();
    const call = request.mock.calls.find(([path]) => path === '/api/scripts');
    const body = JSON.parse(String((call?.[1] as { body: string }).body)) as Record<string, unknown>;
    expect(body.promptVersionId).toBe(VERSION_ID);
    expect(body).not.toHaveProperty('promptRef');
  });
});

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

  it('rejects promptRef with noPrompt', async () => {
    const result = await handlePublishExisting(publishClient(), publishArgs({ promptRef: PROMPT_REF, noPrompt: true }));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Pass noPrompt or a prompt reference, not both');
  });

  it('rejects promptVersionId and promptRef together', async () => {
    const result = await handlePublishExisting(publishClient(), publishArgs({ promptVersionId: VERSION_ID, promptRef: OFFICIAL_REF }));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('both promptVersionId and promptRef were given');
  });

  it('rejects prompt attribution in mode asap', async () => {
    const result = await handlePublishExisting(publishClient(), publishArgs({ mode: 'asap', publishAt: undefined, promptRef: OFFICIAL_REF }));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('mode asap');
  });

  it('rejects a missing publishAt in mode scheduled', async () => {
    const result = await handlePublishExisting(publishClient(), publishArgs({ publishAt: undefined }));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('publishAt');
  });

  it('rejects an official promptRef whose hash does not match the bundled skill', async () => {
    const result = await handlePublishExisting(
      publishClient(),
      publishArgs({ promptRef: 'official:post-engineer-publish@sha256:' + '0'.repeat(64) }),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('does not match the bundled official skill');
  });

  it('rejects skillPath on a remote server', async () => {
    const result = await handlePublishExisting(publishClient(), publishArgs({ skillPath: '/tmp/skill/SKILL.md' }), true);
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('skillPath is only available on the local stdio server');
  });

  it('uses the promptRef from an official skill metadata directly', async () => {
    const result = await handlePublishExisting(publishClient(), publishArgs({ promptRef: OFFICIAL_REF }));
    expect(textOf(result)).not.toContain('make an explicit prompt decision');
  });
});
