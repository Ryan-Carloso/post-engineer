import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';

export const PROMPT_VISIBILITIES = ['private', 'public'] as const;

export type PromptVisibility = (typeof PROMPT_VISIBILITIES)[number];

export const PromptVisibilitySchema = z.enum(PROMPT_VISIBILITIES);

export const PROMPT_KINDS = ['script', 'video', 'image', 'general'] as const;

export type PromptKind = (typeof PROMPT_KINDS)[number];

export const PromptKindSchema = z.enum(PROMPT_KINDS);

export function legacyPromptKind(value: unknown): PromptKind {
  return typeof value === 'string' && (PROMPT_KINDS as readonly string[]).includes(value)
    ? (value as PromptKind)
    : 'general';
}

export const PROMPT_SOURCES = ['own', 'community'] as const;

const PromptSourceSchema = z.enum(PROMPT_SOURCES);

export type PromptSource = (typeof PROMPT_SOURCES)[number];

export const USER_PROMPT_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export const USER_PROMPT_LIMITS = {
  slug: 64,
  title: 120,
  prompt: 20000,
} as const;

export function promptSlugFromTitle(title: string): string | null {
  const base = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, USER_PROMPT_LIMITS.slug)
    .replace(/-+$/g, '');
  return base.length === 0 ? null : base;
}

export function promptSlugCandidate(base: string, attempt: number): string {
  if (attempt <= 1) return base;
  const suffix = `-${attempt}`;
  return `${base.slice(0, USER_PROMPT_LIMITS.slug - suffix.length).replace(/-+$/g, '')}${suffix}`;
}

export const PromptSummarySchema = z.object({
  slug: z.string(),
  title: z.string(),
  source: PromptSourceSchema,
  visibility: PromptVisibilitySchema,
  verified: z.boolean(),
  kind: PromptKindSchema.optional(),
});

export const PromptDetailSchema = PromptSummarySchema.extend({
  prompt: z.string(),
  body: z.string(),
  versionId: z.string().uuid(),
  version: z.number().int().min(1),
});

export const ListPromptsResponseSchema = z.object({
  success: z.literal(true),
  prompts: z.array(PromptSummarySchema),
});

export const GetPromptResponseSchema = z.object({
  success: z.literal(true),
  prompt: PromptDetailSchema,
});

export const CreateUserPromptBodySchema = z
  .object({
    title: z.string().min(1).max(USER_PROMPT_LIMITS.title),
    prompt: z.string().min(1).max(USER_PROMPT_LIMITS.prompt),
    visibility: PromptVisibilitySchema.optional(),
    kind: PromptKindSchema.optional(),
  })
  .strict();

export const UpdateUserPromptBodySchema = z
  .object({
    title: z.string().min(1).max(USER_PROMPT_LIMITS.title).optional(),
    prompt: z.string().min(1).max(USER_PROMPT_LIMITS.prompt).optional(),
    visibility: PromptVisibilitySchema.optional(),
    kind: PromptKindSchema.optional(),
  })
  .strict();

export const DeleteUserPromptResponseSchema = z.object({
  success: z.literal(true),
});

export const PROMPT_PERSONA_LINK_LIMIT = 50;

export const PromptPersonaSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  linked: z.boolean(),
});

export type PromptPersona = z.output<typeof PromptPersonaSchema>;

export const PromptPersonasResponseSchema = z.object({
  success: z.literal(true),
  personas: z.array(PromptPersonaSchema),
});

export const SetPromptPersonasBodySchema = z
  .object({
    personaIds: z.array(z.string().uuid()).max(PROMPT_PERSONA_LINK_LIMIT),
  })
  .strict();

export const PROMPT_SEARCH_MAX_LENGTH = 100;

export const PROMPT_RUN_TOPIC_MAX_LENGTH = 500;

export const ListPromptsQuerySchema = z
  .object({
    q: z.string().max(PROMPT_SEARCH_MAX_LENGTH).optional(),
    source: PromptSourceSchema.optional(),
    kind: PromptKindSchema.optional(),
    personaId: z.string().uuid().optional(),
  })
  .strict();

export const PROMPT_VERSION_LIST_LIMITS = { default: 20, max: 50 } as const;

export const PROMPT_VERSION_PREVIEW_LENGTH = 280;

export const PROMPT_VERSION_MAX = 999_999_999;

export const PROMPT_VERSION_PATTERN = /^[1-9]\d{0,8}$/;

export const ListPromptVersionsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(PROMPT_VERSION_LIST_LIMITS.max).optional(),
    before: z.coerce.number().int().min(2).max(PROMPT_VERSION_MAX).optional(),
  })
  .strict();

export const PromptVersionSummarySchema = z.object({
  versionId: z.string().uuid(),
  version: z.number().int().min(1),
  title: z.string(),
  createdAt: z.string(),
  preview: z.string(),
  previewTruncated: z.boolean(),
  bodyLength: z.number().int().min(1),
  current: z.boolean(),
  kind: PromptKindSchema.optional(),
});

export const ListPromptVersionsResponseSchema = z.object({
  success: z.literal(true),
  currentVersion: z.number().int().min(1),
  versions: z.array(PromptVersionSummarySchema),
  truncated: z.boolean(),
  nextCursor: z.number().int().min(1).nullable(),
});

export const PromptVersionDetailSchema = z.object({
  versionId: z.string().uuid(),
  version: z.number().int().min(1),
  title: z.string(),
  createdAt: z.string(),
  body: z.string(),
  current: z.boolean(),
  kind: PromptKindSchema.optional(),
});

export const GetPromptVersionResponseSchema = z.object({
  success: z.literal(true),
  version: PromptVersionDetailSchema,
});

export const RestorePromptVersionBodySchema = z
  .object({
    expectedCurrentVersion: z.number().int().min(1),
  })
  .strict();

export const RestorePromptVersionResponseSchema = z.object({
  success: z.literal(true),
  restored: z.boolean(),
  prompt: PromptDetailSchema,
});

export const listPrompts = defineEndpoint({
  method: 'GET',
  path: '/api/prompts',
  query: ListPromptsQuerySchema,
  response: ListPromptsResponseSchema,
});

export const getPrompt = defineEndpoint({
  method: 'GET',
  path: '/api/prompts/:slug',
  response: GetPromptResponseSchema,
});

export const createUserPrompt = defineEndpoint({
  method: 'POST',
  path: '/api/prompts',
  body: CreateUserPromptBodySchema,
  response: GetPromptResponseSchema,
});

export const updateUserPrompt = defineEndpoint({
  method: 'PATCH',
  path: '/api/prompts/:slug',
  body: UpdateUserPromptBodySchema,
  response: GetPromptResponseSchema,
});

export const deleteUserPrompt = defineEndpoint({
  method: 'DELETE',
  path: '/api/prompts/:slug',
  response: DeleteUserPromptResponseSchema,
});

export const listPromptVersions = defineEndpoint({
  method: 'GET',
  path: '/api/prompts/:slug/versions',
  query: ListPromptVersionsQuerySchema,
  response: ListPromptVersionsResponseSchema,
});

export const getPromptVersion = defineEndpoint({
  method: 'GET',
  path: '/api/prompts/:slug/versions/:version',
  response: GetPromptVersionResponseSchema,
});

export const restorePromptVersion = defineEndpoint({
  method: 'POST',
  path: '/api/prompts/:slug/versions/:version/restore',
  body: RestorePromptVersionBodySchema,
  response: RestorePromptVersionResponseSchema,
});

export const getPromptPersonas = defineEndpoint({
  method: 'GET',
  path: '/api/prompts/:slug/personas',
  response: PromptPersonasResponseSchema,
});

export const setPromptPersonas = defineEndpoint({
  method: 'PUT',
  path: '/api/prompts/:slug/personas',
  body: SetPromptPersonasBodySchema,
  response: PromptPersonasResponseSchema,
});
