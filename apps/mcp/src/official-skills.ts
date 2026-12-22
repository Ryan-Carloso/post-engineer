import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { PROMPT_REF_SLUG_PATTERN, buildPromptRef } from './contracts/prompt-ref.js';
import { parseSkillMarkdown } from './skill-files.js';

const SKILLS_ROOT = fileURLToPath(new URL('../skills/', import.meta.url));
const MANIFEST_URL = new URL('../skills/manifest.json', import.meta.url);

const ManifestEntrySchema = z.object({
  slug: z.string().regex(PROMPT_REF_SLUG_PATTERN),
  name: z.string().min(1),
  description: z.string().min(1),
  version: z.number().int().positive(),
  file: z.string().min(1),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
});

const ManifestSchema = z.object({
  version: z.literal(1),
  skills: z.array(ManifestEntrySchema),
});

export interface OfficialSkill {
  slug: string;
  name: string;
  description: string;
  version: number;
  hash: string;
  promptRef: string;
  markdown: string;
}

let cachedSkills: readonly OfficialSkill[] | null = null;

export function officialSkills(): readonly OfficialSkill[] {
  if (cachedSkills !== null) return cachedSkills;
  const manifest = ManifestSchema.parse(JSON.parse(readFileSync(MANIFEST_URL, 'utf8')));
  const skills = manifest.skills.map((entry): OfficialSkill => {
    const markdown = readFileSync(`${SKILLS_ROOT}${entry.file}`, 'utf8');
    const parsed = parseSkillMarkdown(markdown, entry.slug);
    const expectedRef = buildPromptRef('official', entry.slug, entry.hash);
    if (parsed.slug !== entry.slug || parsed.hash !== entry.hash) {
      throw new Error(`official skill ${entry.slug} is out of sync with skills/manifest.json; run node scripts/sync-official-skills.mjs`);
    }
    return {
      slug: entry.slug,
      name: entry.name,
      description: entry.description,
      version: entry.version,
      hash: entry.hash,
      promptRef: expectedRef,
      markdown,
    };
  });
  cachedSkills = skills;
  return skills;
}

export function officialSkillUri(slug: string): string {
  return `skill://official/${slug}`;
}

export function officialManifestUri(): string {
  return 'skill://official/manifest.json';
}

export function registerOfficialSkillResources(server: McpServer): void {
  const skills = officialSkills();
  for (const skill of skills) {
    server.registerResource(
      skill.slug,
      officialSkillUri(skill.slug),
      { title: skill.name, description: `${skill.description} (promptRef: ${skill.promptRef})`, mimeType: 'text/markdown' },
      async (uri) => ({
        contents: [{ uri: uri.href, mimeType: 'text/markdown', text: skill.markdown }],
      }),
    );
  }
  server.registerResource(
    'official-skills-manifest',
    officialManifestUri(),
    { title: 'Official Post Engineer skills manifest', description: 'Official skill slugs, versions, SHA-256 hashes and promptRefs.', mimeType: 'application/json' },
    async (uri) => ({
      contents: [{
        uri: uri.href,
        mimeType: 'application/json',
        text: JSON.stringify({
          version: 1,
          skills: skills.map((skill) => ({
            slug: skill.slug,
            name: skill.name,
            description: skill.description,
            version: skill.version,
            hash: skill.hash,
            promptRef: skill.promptRef,
            uri: officialSkillUri(skill.slug),
          })),
        }),
      }],
    }),
  );
}
