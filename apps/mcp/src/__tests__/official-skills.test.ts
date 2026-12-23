import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import type { PostEngineerClient } from '../client.js';
import { officialManifestUri, officialSkills, officialSkillUri } from '../official-skills.js';
import { exportLegacySkills, formatSkillsReport, installOfficialSkills, listOfficialSkills, parseSkillsCommand } from '../skills-cli.js';
import { parseSkillMarkdown, readLocalSkillFile } from '../skill-files.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('official skills manifest', () => {
  it('serves every official skill as a skill://official resource with a content-addressed promptRef', async () => {
    const skills = officialSkills();
    expect(skills.length).toBeGreaterThan(0);
    for (const skill of skills) {
      expect(skill.promptRef).toBe(`official:${skill.slug}@sha256:${skill.hash}`);
      expect(parseSkillMarkdown(skill.markdown, skill.slug).hash).toBe(skill.contentHash);
    }
    const server = createPostEngineerMcpServer({} as unknown as PostEngineerClient, 'stdio');
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'skills-resource-test', version: '0.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    try {
      const { resources } = await client.listResources();
      const uris = resources.map((resource) => resource.uri).sort();
      expect(uris).toEqual([...skills.map((skill) => officialSkillUri(skill.slug)), officialManifestUri()].sort());
      const first = skills[0];
      expect(first).toBeDefined();
      const read = await client.readResource({ uri: officialSkillUri(first?.slug ?? 'missing') });
      const content = read.contents[0];
      expect(content?.mimeType).toBe('text/markdown');
      expect(content).toMatchObject({ text: first?.markdown });
    } finally {
      await client.close();
    }
  });
});

describe('skill directory hashing', () => {
  it('changes the promptRef when any file in the skill directory changes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pe-skill-dir-'));
    const skillDir = join(dir, 'my-skill');
    mkdirSync(skillDir, { recursive: true });
    const skillFile = join(skillDir, 'SKILL.md');
    writeFileSync(skillFile, '---\nname: my-skill\ndescription: local skill\n---\n\nBody\n');
    const before = readLocalSkillFile(skillFile);
    writeFileSync(join(skillDir, 'script.py'), 'print("one")\n');
    const withScript = readLocalSkillFile(skillFile);
    expect(withScript.hash).not.toBe(before.hash);
    expect(withScript.promptRef).not.toBe(before.promptRef);
    writeFileSync(join(skillDir, 'script.py'), 'print("two")\n');
    const changed = readLocalSkillFile(skillFile);
    expect(changed.hash).not.toBe(withScript.hash);
  });

  it('hashes a skill directory the same way however the path is spelled', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pe-skill-path-'));
    writeFileSync(join(dir, 'SKILL.md'), '---\nname: path-skill\ndescription: local\n---\n\nBody\n');
    const plain = readLocalSkillFile(join(dir, 'SKILL.md'));
    const dotted = readLocalSkillFile(`${dir}/./SKILL.md`);
    const name = dir.split('/').pop() ?? '';
    const viaParent = readLocalSkillFile(`${dir}/../${name}/SKILL.md`);
    expect(dotted.hash).toBe(plain.hash);
    expect(viaParent.hash).toBe(plain.hash);
  });

  it('rejects slugs with consecutive or trailing hyphens', () => {
    expect(() => parseSkillMarkdown('---\nname: bad--slug\n---\n\nBody\n', 'bad--slug')).toThrow();
    expect(() => parseSkillMarkdown('---\nname: bad-\n---\n\nBody\n', 'bad-')).toThrow();
  });
});

describe('skills install CLI', () => {
  it('installs official skills atomically, skips unchanged files, and refuses to overwrite local edits', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pe-official-skills-'));
    const first = installOfficialSkills(dir);
    const slugs = officialSkills().map((skill) => skill.slug);
    expect(first.installed.sort()).toEqual([...slugs].sort());
    expect(first.conflicts).toEqual([]);
    for (const slug of slugs) {
      expect(readFileSync(join(dir, slug, 'SKILL.md'), 'utf8')).toContain(`name: ${slug}`);
    }
    const again = installOfficialSkills(dir);
    expect(again.installed).toEqual([]);
    expect(again.unchanged.sort()).toEqual([...slugs].sort());

    const target = join(dir, slugs[0] ?? 'missing', 'SKILL.md');
    writeFileSync(target, `${readFileSync(target, 'utf8')}\nlocal edit\n`);
    const conflict = installOfficialSkills(dir);
    expect(conflict.conflicts).toEqual([slugs[0]]);
    const forced = installOfficialSkills(dir, true);
    expect(forced.updated).toEqual([slugs[0]]);
    expect(readFileSync(target, 'utf8')).not.toContain('local edit');
  });

  it('treats an untracked file in a managed slug path as a conflict', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pe-official-skills-'));
    const slug = officialSkills()[0]?.slug ?? 'missing';
    mkdirSync(join(dir, slug), { recursive: true });
    writeFileSync(join(dir, slug, 'SKILL.md'), '---\nname: mine\ndescription: user copy\n---\n\nmine\n');
    const report = installOfficialSkills(dir);
    expect(report.conflicts).toContain(slug);
    expect(readFileSync(join(dir, slug, 'SKILL.md'), 'utf8')).toContain('mine');
  });

  it('lists official skills with installed status, local path and promptRef', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pe-official-list-'));
    installOfficialSkills(dir);
    const installed = listOfficialSkills(dir);
    for (const skill of officialSkills()) {
      expect(installed).toContain(`${skill.slug} v${skill.version} ${skill.promptRef} · installed (${join(dir, skill.slug, 'SKILL.md')})`);
    }
    const bare = listOfficialSkills(null);
    expect(bare).toContain(officialSkills()[0]?.promptRef ?? 'missing');
    expect(bare).not.toContain('skills dir:');
    expect(bare).not.toContain('installed (');

    rmSync(join(dir, officialSkills()[0]?.slug ?? 'missing', 'SKILL.md'));
    const missing = listOfficialSkills(dir);
    expect(missing).toContain('not installed');
  });

  it('exports legacy own prompts to SKILL.md and refuses to overwrite without --force', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pe-official-export-'));
    const requested: string[] = [];
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = new URL(String(input));
      requested.push(`${url.pathname}${url.search}`);
      if (url.pathname === '/api/prompts') {
        return new Response(JSON.stringify({
          success: true,
          prompts: [
            { slug: 'my-own', title: 'My Own', source: 'own', visibility: 'private', verified: false },
            { slug: 'community-one', title: 'Community', source: 'community', visibility: 'public', verified: true },
          ],
        }), { status: 200 });
      }
      if (url.pathname === '/api/prompts/my-own') {
        return new Response(JSON.stringify({
          success: true,
          prompt: {
            slug: 'my-own',
            title: 'My Own',
            source: 'own',
            visibility: 'private',
            verified: false,
            prompt: 'Write a sharp script.\n',
            body: 'legacy body',
            versionId: '44444444-4444-4444-8444-444444444444',
            version: 2,
          },
        }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });
    const first = await exportLegacySkills({ dir, force: false, apiKey: 'pe_live_x' });
    expect(requested).toEqual(['/api/prompts?source=own', '/api/prompts/my-own']);
    expect(first.exported).toEqual(['my-own']);
    const file = join(dir, 'my-own', 'SKILL.md');
    const markdown = readFileSync(file, 'utf8');
    expect(markdown).toContain('name: my-own');
    expect(markdown).toContain('Write a sharp script.');

    const again = await exportLegacySkills({ dir, force: false, apiKey: 'pe_live_x' });
    expect(again.unchanged).toEqual(['my-own']);
    writeFileSync(file, `${markdown}\nlocal change\n`);
    const conflict = await exportLegacySkills({ dir, force: false, apiKey: 'pe_live_x' });
    expect(conflict.conflicts).toEqual(['my-own']);
    expect(readFileSync(file, 'utf8')).toContain('local change');
    const forced = await exportLegacySkills({ dir, force: true, apiKey: 'pe_live_x' });
    expect(forced.updated).toEqual(['my-own']);
    expect(readFileSync(file, 'utf8')).not.toContain('local change');
  });

  it('refuses to export a prompt whose slug cannot be a skill directory', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pe-official-export-bad-'));
    vi.stubGlobal('fetch', async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/prompts') {
        return new Response(JSON.stringify({
          success: true,
          prompts: [{ slug: '../escape', title: 'Bad', source: 'own', visibility: 'private', verified: false }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({
        success: true,
        prompt: { slug: '../escape', title: 'Bad', source: 'own', visibility: 'private', verified: false, prompt: 'x', body: 'x', versionId: '44444444-4444-4444-8444-444444444444', version: 1 },
      }), { status: 200 });
    });
    await expect(exportLegacySkills({ dir, force: false, apiKey: 'pe_live_x' })).rejects.toThrow('cannot be exported as a skill directory');
  });

  it('parses list and export commands and requires an API key for export', () => {
    expect(parseSkillsCommand(['skills', 'list'], {})).toEqual({ action: 'list', dir: null });
    expect(parseSkillsCommand(['skills', 'list', '--client', 'opencode'], { HOME: '/home/tester' })).toEqual({
      action: 'list',
      dir: '/home/tester/.config/opencode/skills',
    });
    expect(parseSkillsCommand(['skills', 'export', '--dir', '/tmp/skills'], { POST_ENGINEER_API_KEY: 'pe_live_x' })).toEqual({
      action: 'export',
      dir: '/tmp/skills',
      force: false,
      apiKey: 'pe_live_x',
      baseUrl: undefined,
    });
    expect(() => parseSkillsCommand(['skills', 'export', '--dir', '/tmp/skills'], {})).toThrow('POST_ENGINEER_API_KEY');
    expect(() => parseSkillsCommand(['skills', 'list', '--unknown'], {})).toThrow('unknown argument');
  });

  it('parses --client and --dir flags and formats the report', () => {
    expect(parseSkillsCommand(['serve'], {})).toBeNull();
    expect(parseSkillsCommand(['skills', 'install', '--client', 'claude'], { HOME: '/home/tester' })).toEqual({
      action: 'install',
      dir: '/home/tester/.claude/skills',
      force: false,
    });
    expect(parseSkillsCommand(['skills', 'install', '--dir', '/tmp/skills', '--force'], {})).toEqual({
      action: 'install',
      dir: '/tmp/skills',
      force: true,
    });
    expect(() => parseSkillsCommand(['skills', 'install'], {})).toThrow('needs --client or --dir');
    expect(() => parseSkillsCommand(['skills', 'install', '--client', 'unknown'], {})).toThrow('unknown client');
    expect(formatSkillsReport({ dir: '/x', installed: ['a'], updated: [], unchanged: [], conflicts: ['b'], removed: [] })).toContain('conflicts');
  });
});
