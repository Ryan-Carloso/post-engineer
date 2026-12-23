import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { buildPromptRef } from './contracts/prompt-ref.js';
import { OFFICIAL_SKILLS } from './contracts/official-skills.js';
import { parseSkillMarkdown } from './skill-files.js';

export interface OfficialSkill {
  slug: string;
  name: string;
  description: string;
  version: number;
  hash: string;
  promptRef: string;
  contentHash: string;
  markdown: string;
  files: readonly { path: string; content: string }[];
}

let cachedSkills: readonly OfficialSkill[] | null = null;

export function officialSkills(): readonly OfficialSkill[] {
  if (cachedSkills !== null) return cachedSkills;
  const skills = OFFICIAL_SKILLS.map((entry): OfficialSkill => {
    const parsed = parseSkillMarkdown(entry.markdown, entry.slug);
    if (parsed.slug !== entry.slug || parsed.hash !== entry.contentHash) {
      throw new Error(`official skill ${entry.slug} is out of sync with the bundled manifest; run node apps/mcp/scripts/sync-official-skills.mjs && node scripts/sync-contracts.mjs`);
    }
    return {
      slug: entry.slug,
      name: entry.name,
      description: entry.description,
      version: entry.version,
      hash: entry.hash,
      promptRef: buildPromptRef('official', entry.slug, entry.hash),
      contentHash: entry.contentHash,
      markdown: entry.markdown,
      files: entry.files,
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
