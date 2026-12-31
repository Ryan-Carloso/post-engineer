import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import type { PostEngineerClient } from '../client.js';
import { officialManifestUri, officialSkills } from '../official-skills.js';
import { parseSkillMarkdown, readLocalSkillFile } from '../skill-files.js';
import {
  executeSkillsCommand,
  exportLegacySkills,
  formatSkillsReport,
  installOfficialSkills,
  parseSkillsCommand,
} from '../skills-cli.js';
import { promptDecisionFailure, resolveSkillPath } from '../prompt-decision.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function textOf(response: { content: Array<{ type: string; text?: string }>; isError?: boolean }): string {
  const block = response.content[0];
  return block?.type === 'text' && typeof block.text === 'string' ? block.text : '';
}

async function withSkillsClient(run: (call: (args: Record<string, unknown>) => Promise<{ content: Array<{ type: string; text?: string }>; isError?: boolean }>, readResource: (uri: string) => Promise<unknown>) => Promise<void>): Promise<void> {
  const server = createPostEngineerMcpServer({} as unknown as PostEngineerClient, 'stdio');
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'skills-tool-test', version: '0.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    await run(
      async (args) => client.callTool({ name: 'skills', arguments: args }) as Promise<{ content: Array<{ type: string; text?: string }>; isError?: boolean }>,
      async (uri) => client.readResource({ uri }),
    );
  } finally {
    await client.close();
  }
}

describe('skills tool', () => {
  it('lists official skills and serves one by slug or refuses an unknown slug', async () => {
    await withSkillsClient(async (call) => {
      const listed = await call({ action: 'list' });
      expect(listed.isError).toBeUndefined();
      const parsed = JSON.parse(textOf(listed)) as { success: boolean; skills: Array<{ slug: string; promptRef: string }> };
      expect(parsed.success).toBe(true);
      expect(parsed.skills.map((skill) => skill.slug).sort()).toEqual(officialSkills().map((skill) => skill.slug).sort());
      const first = parsed.skills[0];
      expect(first?.promptRef).toContain('official:');

      const got = await call({ action: 'get', slug: first?.slug });
      expect(got.isError).toBeUndefined();
      expect(textOf(got)).toContain('post-engineer-');
      const missing = await call({ action: 'get', slug: 'not-a-skill' });
      expect(missing.isError).toBe(true);
      expect(textOf(missing)).toContain('unknown official skill');
    });
  });

  it('serves the manifest resource with promptRefs', async () => {
    await withSkillsClient(async (_call, readResource) => {
      const result = (await readResource(officialManifestUri())) as { contents: Array<{ text?: string }> };
      const parsed = JSON.parse(result.contents[0]?.text ?? '') as { skills: Array<{ promptRef: string }> };
      expect(parsed.skills.length).toBeGreaterThan(0);
      expect(parsed.skills[0]?.promptRef).toContain('sha256:');
    });
  });
});

describe('skill file parsing edge cases', () => {
  it('walks nested files, skips hidden entries, and rejects oversized directories', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pe-skill-walk-'));
    const skillDir = join(dir, 'walk-skill');
    mkdirSync(join(skillDir, 'scripts'), { recursive: true });
    writeFileSync(join(skillDir, 'SKILL.md'), '---\nname: walk-skill\ndescription: walk\n---\n\nBody\n');
    const before = readLocalSkillFile(join(skillDir, 'SKILL.md'));
    writeFileSync(join(skillDir, '.hidden'), 'ignored\n');
    expect(readLocalSkillFile(join(skillDir, 'SKILL.md')).hash).toBe(before.hash);
    writeFileSync(join(skillDir, 'scripts', 'run.py'), 'print(1)\n');
    expect(readLocalSkillFile(join(skillDir, 'SKILL.md')).hash).not.toBe(before.hash);
    writeFileSync(join(skillDir, 'big.bin'), Buffer.alloc(2 * 1024 * 1024 + 1));
    expect(() => readLocalSkillFile(join(skillDir, 'SKILL.md'))).toThrow('larger than');
    rmSync(join(skillDir, 'big.bin'));
    for (let index = 0; index < 201; index += 1) {
      writeFileSync(join(skillDir, `f${index}.txt`), 'x');
    }
    expect(() => readLocalSkillFile(join(skillDir, 'SKILL.md'))).toThrow('more than 200 files');
  });

  it('falls back to a parent directory slug and validates frontmatter and sizes', () => {
    expect(parseSkillMarkdown('Body without frontmatter', 'My Skill!! 2026')).toMatchObject({ slug: 'my-skill-2026' });
    expect(parseSkillMarkdown('---\ndescription: "quoted desc"\n---\nBody', 'parent-dir')).toMatchObject({
      slug: 'parent-dir',
      description: 'quoted desc',
    });
    expect(parseSkillMarkdown('---\nname: ok\n---', 'ok').markdown).toContain('name: ok');
    expect(parseSkillMarkdown('---\ndescription: x\n  name: nested\n---\nBody', 'parent-dir').slug).toBe('parent-dir');
    expect(() => parseSkillMarkdown('---\nname: Bad Name\n---\nBody', 'bad')).toThrow('frontmatter name');
    expect(() => parseSkillMarkdown('---\ndescription: x\n---\nBody', '---')).toThrow('valid name');

    const dir = mkdtempSync(join(tmpdir(), 'pe-skill-limits-'));
    mkdirSync(join(dir, 'skill-dir'));
    expect(() => readLocalSkillFile(join(dir, 'skill-dir'))).toThrow('regular file');
    const bigFile = join(dir, 'big-skill.md');
    writeFileSync(bigFile, `---\nname: big\n---\n${'x'.repeat(33 * 1024)}`);
    expect(() => readLocalSkillFile(bigFile)).toThrow('larger than');
  });
});

describe('skills CLI edge cases', () => {
  it('refuses an invalid installed manifest and prunes removed skills', () => {
    const invalidDir = mkdtempSync(join(tmpdir(), 'pe-skills-invalid-'));
    writeFileSync(join(invalidDir, '.post-engineer-official.json'), '{bad json');
    expect(() => installOfficialSkills(invalidDir)).toThrow('not a valid Post Engineer skills manifest');

    const dir = mkdtempSync(join(tmpdir(), 'pe-skills-prune-'));
    const markdown = '---\nname: gone-skill\ndescription: gone\n---\n\nBody\n';
    mkdirSync(join(dir, 'gone-skill'), { recursive: true });
    writeFileSync(join(dir, 'gone-skill', 'SKILL.md'), markdown);
    writeFileSync(join(dir, 'gone-skill', 'keep.txt'), 'keep');
    const hash = readLocalSkillFile(join(dir, 'gone-skill', 'SKILL.md')).hash;
    writeFileSync(join(dir, '.post-engineer-official.json'), JSON.stringify({ version: 1, skills: { 'gone-skill': { hash, version: 1 } } }));
    const report = installOfficialSkills(dir);
    expect(report.removed).toContain('gone-skill');
    expect(existsSync(join(dir, 'gone-skill'))).toBe(false);
  });

  it('refuses a manifest whose skill name escapes the skills dir and deletes nothing', () => {
    const base = mkdtempSync(join(tmpdir(), 'pe-skills-traversal-'));
    const dir = join(base, 'skills');
    const victim = join(base, 'victim');
    mkdirSync(dir, { recursive: true });
    mkdirSync(victim, { recursive: true });
    const markdown = '---\nname: victim\ndescription: victim\n---\n\nBody\n';
    writeFileSync(join(victim, 'SKILL.md'), markdown);
    const hash = readLocalSkillFile(join(victim, 'SKILL.md')).hash;
    writeFileSync(join(dir, '.post-engineer-official.json'), JSON.stringify({ version: 1, skills: { '../victim': { hash, version: 1 } } }));
    expect(() => installOfficialSkills(dir)).toThrow('not a valid Post Engineer skills manifest');
    expect(existsSync(join(victim, 'SKILL.md'))).toBe(true);
  });

  it('does not save a prompt whose detail reply is not the user own prompt', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pe-skills-export-owner-'));
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/prompts') {
        return Response.json({ success: true, prompts: [{ slug: 'mine', title: 'Mine', source: 'own', visibility: 'private', verified: false }] });
      }
      return Response.json({
        success: true,
        prompt: {
          slug: 'mine',
          title: 'Mine',
          source: 'community',
          visibility: 'public',
          verified: false,
          kind: 'general',
          prompt: 'someone else',
          body: 'someone else',
          versionId: '11111111-1111-4111-8111-111111111111',
          version: 1,
        },
      });
    });
    const report = await exportLegacySkills({ dir, force: false, apiKey: 'pe_live_x', baseUrl: 'https://example.test' });
    expect(existsSync(join(dir, 'mine', 'SKILL.md'))).toBe(false);
    expect(report.skipped).toContain('mine');
    expect(report.exported).toEqual([]);
    const formatted = await executeSkillsCommand({ action: 'export', dir, force: false, apiKey: 'pe_live_x', baseUrl: 'https://example.test' });
    expect(formatted).toContain('skipped (no longer your own prompt, left unsaved): mine');
  });

  it('does not save a prompt whose detail reply carries a different slug', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pe-skills-export-slug-'));
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/prompts') {
        return Response.json({ success: true, prompts: [{ slug: 'mine', title: 'Mine', source: 'own', visibility: 'private', verified: false }] });
      }
      return Response.json({
        success: true,
        prompt: {
          slug: 'other',
          title: 'Other',
          source: 'own',
          visibility: 'private',
          verified: false,
          kind: 'general',
          prompt: 'other prompt',
          body: 'other prompt',
          versionId: '11111111-1111-4111-8111-111111111111',
          version: 1,
        },
      });
    });
    const report = await exportLegacySkills({ dir, force: false, apiKey: 'pe_live_x', baseUrl: 'https://example.test' });
    expect(existsSync(join(dir, 'mine', 'SKILL.md'))).toBe(false);
    expect(existsSync(join(dir, 'other', 'SKILL.md'))).toBe(false);
    expect(report.skipped).toContain('mine');
  });

  it('treats an unparseable skill file as a conflict and runs CLI commands', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pe-skills-conflict-'));
    const slug = officialSkills()[0]?.slug ?? 'missing';
    mkdirSync(join(dir, slug), { recursive: true });
    writeFileSync(join(dir, slug, 'SKILL.md'), 'not a skill file');
    expect(installOfficialSkills(dir).conflicts).toContain(slug);

    expect(parseSkillsCommand(['skills', 'install', '--client', 'dir'], { POST_ENGINEER_SKILLS_DIR: '/tmp/skills' })).toEqual({
      action: 'install',
      dir: '/tmp/skills',
      force: false,
    });
    expect(() => parseSkillsCommand(['skills', 'install', '--client', 'dir'], {})).toThrow('POST_ENGINEER_SKILLS_DIR');
    expect(() => parseSkillsCommand(['skills', 'bogus'], {})).toThrow('usage:');
    expect(() => parseSkillsCommand(['skills', 'list', '--dir'], {})).toThrow('missing value');
    expect(await executeSkillsCommand({ action: 'list', dir })).toContain('skills dir:');
    const fresh = mkdtempSync(join(tmpdir(), 'pe-skills-fresh-'));
    expect(await executeSkillsCommand({ action: 'install', dir: fresh, force: false })).toContain('installed:');
    expect(formatSkillsReport({ dir: '/x', installed: ['a'], updated: ['b'], unchanged: ['c'], conflicts: ['d'], removed: ['e'] })).toContain('removed: e');
  });

  it('covers export failures and shape checks', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pe-skills-export-err-'));
    vi.stubGlobal('fetch', async () => new Response('down', { status: 503 }));
    await expect(exportLegacySkills({ dir, force: false, apiKey: 'pe_live_x' })).rejects.toThrow('HTTP 503');

    vi.stubGlobal('fetch', async () => Response.json({ success: true, prompts: 'nope' }));
    await expect(exportLegacySkills({ dir, force: false, apiKey: 'pe_live_x' })).rejects.toThrow('unexpected shape');

    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/prompts') {
        return Response.json({ success: true, prompts: [{ slug: 'mine', title: 'Mine', source: 'own', visibility: 'private', verified: false }] });
      }
      return Response.json({ success: true, prompt: { slug: 'mine' } });
    });
    await expect(exportLegacySkills({ dir, force: false, apiKey: 'pe_live_x' })).rejects.toThrow('unexpected shape');

    vi.stubGlobal('fetch', async () => Response.json({ success: true, prompts: [] }));
    expect(await executeSkillsCommand({ action: 'export', dir, force: false, apiKey: 'pe_live_x', baseUrl: 'https://example.test' })).toContain('skills dir:');
  });
});

describe('prompt decision helpers', () => {
  it('reports remote and unreadable skill paths and asap attribution errors', () => {
    expect(resolveSkillPath({ skillPath: '/tmp/a/SKILL.md' }, true)).toMatchObject({ kind: 'error' });
    expect(resolveSkillPath({ skillPath: '/definitely/missing/SKILL.md' }, false)).toMatchObject({ kind: 'error' });
    expect(resolveSkillPath({ promptRef: `official:missing-skill@sha256:${'a'.repeat(64)}` }, false)).toMatchObject({ kind: 'error' });
    const decision = promptDecisionFailure({ mode: 'asap', promptRef: `local:my-skill@sha256:${'a'.repeat(64)}` });
    expect(decision).toContain('mode asap');
  });
});
