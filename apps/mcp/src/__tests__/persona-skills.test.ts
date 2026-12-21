import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createPostEngineerMcpServer } from '../index.js';
import { PostEngineerClient } from '../client.js';
import { createPersonaSkill, getPersonaSkill, listPersonaSkills, updatePersonaSkill } from '../client-persona-skills.js';

const MARIA = '11111111-1111-4111-8111-111111111111';
const BASE = 'https://api.example.test';
const MARKDOWN = '# Product review\n\nUse when reviewing a product\n\n---\n\nMention three concrete facts.\n';
const SKILL = {
  slug: 'product-review',
  name: 'Product review',
  description: 'Use when reviewing a product',
  version: 1,
  updatedAt: '2026-12-20T00:00:00Z',
  markdown: MARKDOWN,
};

interface Seen {
  method: string;
  path: string;
  body: unknown;
}

function setup(routes: Record<string, unknown>) {
  const seen: Seen[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const parsed = new URL(url);
      const method = init.method ?? 'GET';
      seen.push({ method, path: `${parsed.pathname}${parsed.search}`, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
      return Response.json(routes[`${method} ${parsed.pathname}`] ?? { success: true });
    }),
  );
  const api = new PostEngineerClient({ apiKey: 'pe_test', baseUrl: BASE });
  return {
    seen,
    api,
    async call(tool: string, args: Record<string, unknown>) {
      const server = createPostEngineerMcpServer(api, 'stdio');
      const [a, b] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 't', version: '0.0.0' });
      await Promise.all([server.connect(b), client.connect(a)]);
      try {
        const result = await client.callTool({ name: tool, arguments: args });
        const content = result.content as Array<{ type: string; text?: string }>;
        return { isError: result.isError === true, text: content.map((part) => part.text ?? '').join('\n') };
      } finally {
        await client.close();
      }
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('persona skills client', () => {
  it('lists and reads one skill', async () => {
    const { api, seen } = setup({
      'GET /api/persona/skills': { success: true, skills: [{ slug: SKILL.slug, name: SKILL.name, description: SKILL.description, version: 1, updatedAt: SKILL.updatedAt }] },
      'GET /api/persona/skills/product-review': { success: true, skill: SKILL },
    });
    await expect(listPersonaSkills(api, MARIA)).resolves.toMatchObject({ skills: [{ slug: 'product-review' }] });
    await expect(getPersonaSkill(api, MARIA, 'product-review')).resolves.toMatchObject({ skill: { markdown: MARKDOWN } });
    expect(seen.map((entry) => `${entry.method} ${entry.path}`)).toEqual([
      `GET /api/persona/skills?personaId=${MARIA}`,
      `GET /api/persona/skills/product-review?personaId=${MARIA}`,
    ]);
  });

  it('creates and updates with parsed markdown and rejects invalid markdown before any request', async () => {
    const { api, seen } = setup({
      'POST /api/persona/skills': { success: true, skill: SKILL },
      'PATCH /api/persona/skills/product-review': { success: true, skill: { ...SKILL, version: 2 } },
    });
    await expect(createPersonaSkill(api, { personaId: MARIA, slug: 'product-review', markdown: MARKDOWN })).resolves.toMatchObject({ skill: { version: 1 } });
    await expect(updatePersonaSkill(api, { personaId: MARIA, slug: 'product-review', markdown: MARKDOWN })).resolves.toMatchObject({ skill: { version: 2 } });
    expect(seen[0]).toMatchObject({ method: 'POST', path: '/api/persona/skills', body: { personaId: MARIA, slug: 'product-review', markdown: MARKDOWN } });
    expect(seen[1]).toMatchObject({ method: 'PATCH', path: '/api/persona/skills/product-review', body: { personaId: MARIA, markdown: MARKDOWN } });
    await expect(createPersonaSkill(api, { personaId: MARIA, slug: 'product-review', markdown: 'nope' })).rejects.toThrow('first line must be "# <name>"');
    expect(seen).toHaveLength(2);
  });
});

describe('persona_skills tools', () => {
  it('list returns summaries without bodies and get returns the full skill file', async () => {
    const { call, seen } = setup({
      'GET /api/persona/skills': { success: true, skills: [{ slug: SKILL.slug, name: SKILL.name, description: SKILL.description, version: 1, updatedAt: SKILL.updatedAt }] },
      'GET /api/persona/skills/product-review': { success: true, skill: SKILL },
    });
    const list = await call('persona_skills', { action: 'list', persona: MARIA });
    expect(list.isError).toBe(false);
    expect(list.text).toContain('"slug":"product-review"');
    expect(list.text).not.toContain('Mention three concrete facts');
    const get = await call('persona_skills', { action: 'get', persona: MARIA, slug: 'product-review' });
    expect(get.isError).toBe(false);
    expect(get.text).toContain('Mention three concrete facts');
    expect(seen.map((entry) => entry.path.split('?')[0])).toEqual(['/api/persona/skills', '/api/persona/skills/product-review']);
  });

  it('create and update send the markdown and reject malformed markdown before any request', async () => {
    const { call, seen } = setup({
      'POST /api/persona/skills': { success: true, skill: SKILL },
      'PATCH /api/persona/skills/product-review': { success: true, skill: { ...SKILL, version: 2 } },
    });
    const created = await call('persona_skills_write', { action: 'create', persona: MARIA, slug: 'product-review', markdown: MARKDOWN });
    expect(created.isError).toBe(false);
    expect(created.text).toContain('"version":1');
    const updated = await call('persona_skills_write', { action: 'update', persona: MARIA, slug: 'product-review', markdown: MARKDOWN });
    expect(updated.isError).toBe(false);
    expect(updated.text).toContain('"version":2');
    const bad = await call('persona_skills_write', { action: 'create', persona: MARIA, slug: 'product-review', markdown: 'bad' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('markdown:');
    expect(seen).toHaveLength(2);
  });

  it('moved actions name the tool that offers them now', async () => {
    const { call, seen } = setup({});
    const read = await call('persona_skills', { action: 'create', persona: MARIA });
    expect(read.isError).toBe(true);
    expect(read.text).toContain('It moved: call persona_skills_write with action create.');
    const write = await call('persona_skills_write', { action: 'list', persona: MARIA });
    expect(write.isError).toBe(true);
    expect(write.text).toContain('It moved: call persona_skills with action list.');
    expect(seen).toEqual([]);
  });
});
