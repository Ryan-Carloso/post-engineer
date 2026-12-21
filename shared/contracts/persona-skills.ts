import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';

import {
  PERSONA_SKILL_BODY_MAX_LENGTH,
  PERSONA_SKILL_DESCRIPTION_MAX_LENGTH,
  PERSONA_SKILL_MARKDOWN_MAX_BYTES,
  PERSONA_SKILL_NAME_MAX_LENGTH,
  PERSONA_SKILL_SLUG_PATTERN,
} from './persona-skills-limits.js';

export * from './persona-skills-limits.js';

const PersonaSkillNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(PERSONA_SKILL_NAME_MAX_LENGTH)
  .refine((value) => !/[\r\n]/.test(value), { message: 'must be a single line' });

const PersonaSkillDescriptionSchema = z
  .string()
  .trim()
  .min(1)
  .max(PERSONA_SKILL_DESCRIPTION_MAX_LENGTH)
  .refine((value) => !/[\r\n]/.test(value), { message: 'must be a single line' });

const PersonaSkillBodySchema = z
  .string()
  .trim()
  .min(1)
  .max(PERSONA_SKILL_BODY_MAX_LENGTH);

const PersonaSkillMarkdownSchema = z
  .string()
  .refine((value) => new TextEncoder().encode(value).length <= PERSONA_SKILL_MARKDOWN_MAX_BYTES, {
    message: `markdown: at most ${PERSONA_SKILL_MARKDOWN_MAX_BYTES} bytes`,
  });

export const PersonaSkillSlugSchema = z
  .string()
  .regex(PERSONA_SKILL_SLUG_PATTERN, 'slug: lowercase letters, digits and hyphens, up to 64 characters');

export interface PersonaSkillValue {
  name: string;
  description: string;
  body: string;
}

type ParsedPersonaSkillMarkdown = { ok: true; value: PersonaSkillValue } | { ok: false; error: string };

const SKILL_TITLE = '# ';

function skillError(error: string): ParsedPersonaSkillMarkdown {
  return { ok: false, error };
}

export function renderPersonaSkillMarkdown(skill: PersonaSkillValue): string {
  return `${SKILL_TITLE}${skill.name}\n\n${skill.description}\n\n---\n\n${skill.body.trimEnd()}\n`;
}

export function parsePersonaSkillMarkdown(markdown: string): ParsedPersonaSkillMarkdown {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  if (new TextEncoder().encode(normalized).length > PERSONA_SKILL_MARKDOWN_MAX_BYTES) {
    return skillError(`markdown: at most ${PERSONA_SKILL_MARKDOWN_MAX_BYTES} bytes`);
  }
  const lines = normalized.split('\n');
  while (lines.length > 0 && lines[0]?.trim() === '') lines.shift();
  const title = lines[0];
  if (title === undefined || !title.startsWith(SKILL_TITLE)) {
    return skillError('markdown: the first line must be "# <name>"');
  }
  const separatorIndex = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  if (separatorIndex === -1) return skillError('markdown: missing the "---" line after the header');
  const nameLine = title.slice(SKILL_TITLE.length).trim();
  if (/^#/.test(nameLine)) return skillError('markdown: the header must be "# <name>"');
  const headerLines = lines.slice(1, separatorIndex).map((line) => line.trim()).filter((line) => line.length > 0);
  if (headerLines.some((line) => line.startsWith('#'))) {
    return skillError('markdown: headings are not allowed in the skill header');
  }
  const description = headerLines.join(' ');
  const body = lines.slice(separatorIndex + 1).join('\n').trim();
  const parsed = z
    .object({ name: PersonaSkillNameSchema, description: PersonaSkillDescriptionSchema, body: PersonaSkillBodySchema })
    .safeParse({ name: nameLine, description, body });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path[0] ?? 'markdown';
    return skillError(`${String(field)}: ${issue?.message ?? 'invalid'}`);
  }
  return { ok: true, value: parsed.data };
}

const versionNumber = z.number().int().positive();

const PersonaSkillSummarySchema = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  version: versionNumber,
  updatedAt: z.string(),
});

export type PersonaSkillSummary = z.infer<typeof PersonaSkillSummarySchema>;

const PersonaSkillSchema = PersonaSkillSummarySchema.extend({
  markdown: z.string(),
});

export type PersonaSkill = z.infer<typeof PersonaSkillSchema>;

export const ListPersonaSkillsQuerySchema = z.strictObject({
  personaId: z.string().min(1),
});

export const ListPersonaSkillsResponseSchema = z.object({
  success: z.literal(true),
  skills: z.array(PersonaSkillSummarySchema),
});

export const GetPersonaSkillQuerySchema = z.strictObject({
  personaId: z.string().min(1),
});

export const GetPersonaSkillResponseSchema = z.object({
  success: z.literal(true),
  skill: PersonaSkillSchema,
});

export const CreatePersonaSkillBodySchema = z.strictObject({
  personaId: z.string().min(1),
  slug: PersonaSkillSlugSchema,
  markdown: PersonaSkillMarkdownSchema,
});

export const UpdatePersonaSkillBodySchema = z.strictObject({
  personaId: z.string().min(1),
  markdown: PersonaSkillMarkdownSchema,
});

export const PersonaSkillResponseSchema = z.object({
  success: z.literal(true),
  skill: PersonaSkillSchema,
});

export const listPersonaSkills = defineEndpoint({
  method: 'GET',
  path: '/api/persona/skills',
  query: ListPersonaSkillsQuerySchema,
  response: ListPersonaSkillsResponseSchema,
});

export const getPersonaSkill = defineEndpoint({
  method: 'GET',
  path: '/api/persona/skills/:slug',
  query: GetPersonaSkillQuerySchema,
  response: GetPersonaSkillResponseSchema,
});

export const createPersonaSkill = defineEndpoint({
  method: 'POST',
  path: '/api/persona/skills',
  body: CreatePersonaSkillBodySchema,
  response: PersonaSkillResponseSchema,
});

export const updatePersonaSkill = defineEndpoint({
  method: 'PATCH',
  path: '/api/persona/skills/:slug',
  body: UpdatePersonaSkillBodySchema,
  response: PersonaSkillResponseSchema,
});
