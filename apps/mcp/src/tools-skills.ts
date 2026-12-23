import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, registerActionTool } from './action-tool.js';
import { officialSkills, officialSkillUri } from './official-skills.js';
import { READ_ONLY_LOCAL, titled } from './tool-annotations.js';
import type { McpToolResponse } from './tools-call.js';

const SKILLS_READ_SPECS = {
  list: {},
  get: {
    slug: z.string().min(1, 'slug is required').describe('Official skill slug from skills (action: list).'),
  },
};

const SKILLS_DESCRIPTION = actionDescription(
  'Read the official Post Engineer skills bundled with this server, read-only. list: every official skill with its slug, version, description, SHA-256 hash and promptRef. get: one official skill in full (markdown + promptRef) so you can follow it and pass its promptRef as attribution. Local user skills are SKILL.md directories on the user\'s machine: pass skillPath on the local stdio server to hash one at use time.',
  SKILLS_READ_SPECS,
);

function listResponse(): McpToolResponse {
  const skills = officialSkills().map((skill) => ({
    slug: skill.slug,
    name: skill.name,
    description: skill.description,
    version: skill.version,
    hash: skill.hash,
    promptRef: skill.promptRef,
    uri: officialSkillUri(skill.slug),
  }));
  return { content: [{ type: 'text', text: JSON.stringify({ success: true, skills }) }] };
}

function getResponse(slug: string): McpToolResponse {
  const skill = officialSkills().find((candidate) => candidate.slug === slug);
  if (skill === undefined) {
    return {
      content: [{
        type: 'text',
        text: `Error in skills · get: unknown official skill "${slug}". Call skills (action: list) for the bundled official skill slugs.`,
      }],
      isError: true,
    };
  }
  return {
    content: [{
      type: 'text',
      text: JSON.stringify({
        success: true,
        skill: {
          slug: skill.slug,
          name: skill.name,
          description: skill.description,
          version: skill.version,
          hash: skill.hash,
          promptRef: skill.promptRef,
          markdown: skill.markdown,
        },
      }),
    }],
  };
}

export function registerSkillTools(server: McpServer): void {
  registerActionTool(
    server,
    'skills',
    SKILLS_DESCRIPTION,
    SKILLS_READ_SPECS,
    titled(READ_ONLY_LOCAL, 'Read official skills'),
    {
      list: async () => listResponse(),
      get: async (args) => getResponse(args.slug),
    },
  );
}
