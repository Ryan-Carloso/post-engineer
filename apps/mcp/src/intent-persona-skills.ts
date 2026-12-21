import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { actionDescription, movedTo, registerActionTool } from './action-tool.js';
import type { PostEngineerClient } from './client.js';
import {
  createPersonaSkill,
  getPersonaSkill,
  listPersonaSkills,
  updatePersonaSkill,
} from './client-persona-skills.js';
import {
  PERSONA_SKILLS_MAX_PER_PERSONA,
  PERSONA_SKILL_MARKDOWN_MAX_BYTES,
  PERSONA_SKILL_SLUG_PATTERN,
} from './contracts/persona-skills.js';
import { personaRefShape, withPersona } from './refs.js';
import { READ_ONLY_LOCAL, DESTRUCTIVE_LOCAL, titled } from './tool-annotations.js';
import { handleLibraryCall } from './tools-call.js';

const SKILL_SLUG = z
  .string()
  .max(64)
  .regex(PERSONA_SKILL_SLUG_PATTERN, 'A skill slug is lowercase letters, digits and hyphens, up to 64 characters.')
  .describe('Skill slug: lowercase letters, digits and hyphens.');

const SKILL_MARKDOWN = z
  .string()
  .refine((value) => new TextEncoder().encode(value).length <= PERSONA_SKILL_MARKDOWN_MAX_BYTES, {
    message: `markdown: at most ${PERSONA_SKILL_MARKDOWN_MAX_BYTES} bytes`,
  })
  .describe(
    'Full skill file: "# Name", a one-line description, then "---", then the instructions body. At most 32 KB.',
  );

const SKILL_READ_SPECS = {
  list: personaRefShape({}),
  get: personaRefShape({ slug: SKILL_SLUG }),
};

const SKILL_WRITE_SPECS = {
  create: personaRefShape({ slug: SKILL_SLUG, markdown: SKILL_MARKDOWN }),
  update: personaRefShape({ slug: SKILL_SLUG, markdown: SKILL_MARKDOWN }),
};

export function registerPersonaSkillsTools(server: McpServer, client: PostEngineerClient): void {
  registerActionTool(
    server,
    'persona_skills',
    actionDescription(
      `Skills of a persona, read-only. list returns each skill's slug, name, description, version and updatedAt (no bodies); open only the one you need with get, which returns the full skill file. A persona keeps at most ${PERSONA_SKILLS_MAX_PER_PERSONA} skills. To create or change one, use persona_skills_write.`,
      SKILL_READ_SPECS,
    ),
    SKILL_READ_SPECS,
    titled(READ_ONLY_LOCAL, 'Read the persona skills'),
    {
      list: (args) =>
        withPersona(client, args, (resolved) =>
          handleLibraryCall('persona_skills', 'list', () => listPersonaSkills(client, resolved.personaId)),
        ),
      get: (args) =>
        withPersona(client, args, (resolved: { personaId: string; slug: string }) =>
          handleLibraryCall('persona_skills', 'get', () => getPersonaSkill(client, resolved.personaId, resolved.slug)),
        ),
    },
    { movedActions: movedTo('persona_skills_write', SKILL_WRITE_SPECS) },
  );

  registerActionTool(
    server,
    'persona_skills_write',
    actionDescription(
      `Create or update a skill of a persona. markdown is the whole skill file: "# Name", a one-line description, "---", then the body (at most 32 KB); the server parses it fail-fast. create refuses a slug the persona already has; update replaces the file. A persona keeps at most ${PERSONA_SKILLS_MAX_PER_PERSONA} skills.`,
      SKILL_WRITE_SPECS,
    ),
    SKILL_WRITE_SPECS,
    titled(DESTRUCTIVE_LOCAL, 'Write the persona skills'),
    {
      create: (args) =>
        withPersona(client, args, (resolved: { personaId: string; slug: string; markdown: string }) =>
          handleLibraryCall('persona_skills_write', 'create', () =>
            createPersonaSkill(client, { personaId: resolved.personaId, slug: resolved.slug, markdown: resolved.markdown }),
          ),
        ),
      update: (args) =>
        withPersona(client, args, (resolved: { personaId: string; slug: string; markdown: string }) =>
          handleLibraryCall('persona_skills_write', 'update', () =>
            updatePersonaSkill(client, { personaId: resolved.personaId, slug: resolved.slug, markdown: resolved.markdown }),
          ),
        ),
    },
    { movedActions: movedTo('persona_skills', SKILL_READ_SPECS) },
  );
}
