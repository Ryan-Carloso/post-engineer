import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';
import { PersonaBibleSchema, hasControlCharacter } from './persona-bible.js';
import { ThumbnailTagsSchema } from './thumbnail-tags.js';
import {
  PERSONA_MEMORY_CONTENT_MAX_LENGTH,
  PERSONA_MEMORY_KINDS,
  PERSONA_MEMORY_LIST_MAX_LIMIT,
  PERSONA_MEMORY_SOURCE_MAX_LENGTH,
} from './persona-memory-limits.js';

export * from './persona-memory-limits.js';

export const PersonaMemoryKindSchema = z.enum(PERSONA_MEMORY_KINDS);
export type PersonaMemoryKind = z.infer<typeof PersonaMemoryKindSchema>;

export const PersonaMemoryContentSchema = z
  .string()
  .trim()
  .min(1)
  .max(PERSONA_MEMORY_CONTENT_MAX_LENGTH)
  .refine((value) => !hasControlCharacter(value, true), { message: 'must be text without control characters' });

export const PersonaMemorySourceSchema = z
  .string()
  .trim()
  .min(1)
  .max(PERSONA_MEMORY_SOURCE_MAX_LENGTH)
  .refine((value) => !hasControlCharacter(value, false), { message: 'must be a single line without control characters' });

export const PersonaMemorySchema = z.object({
  id: z.string(),
  personaId: z.string(),
  kind: PersonaMemoryKindSchema,
  content: z.string(),
  source: z.string(),
  pinned: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type PersonaMemory = z.infer<typeof PersonaMemorySchema>;

export const AddPersonaMemoryBodySchema = z.strictObject({
  personaId: z.string().min(1),
  kind: PersonaMemoryKindSchema,
  content: PersonaMemoryContentSchema,
  source: PersonaMemorySourceSchema.optional(),
  pinned: z.boolean().optional(),
});

export const UpdatePersonaMemoryBodySchema = z
  .strictObject({
    kind: PersonaMemoryKindSchema.optional(),
    content: PersonaMemoryContentSchema.optional(),
    pinned: z.boolean().optional(),
  })
  .refine((body) => body.kind !== undefined || body.content !== undefined || body.pinned !== undefined, {
    message: 'send at least one of kind, content or pinned',
  });

export const ListPersonaMemoriesQuerySchema = z.object({
  personaId: z.string().min(1),
  kind: PersonaMemoryKindSchema.optional(),
  limit: z.coerce.number().int().min(1).max(PERSONA_MEMORY_LIST_MAX_LIMIT).optional(),
});

export function firstIssue(error: z.ZodError, root: string): string {
  const issue = error.issues[0];
  const path = [root, ...(issue?.path ?? []).map(String)].filter((part) => part.length > 0).join('.');
  return `${path}: ${issue?.message ?? 'invalid'}`;
}

const MemoryResponseSchema = z.object({ success: z.literal(true), memory: PersonaMemorySchema });

export const ListPersonaMemoriesResponseSchema = z.object({
  success: z.literal(true),
  memories: z.array(PersonaMemorySchema),
  total: z.number().int(),
});

const DeletePersonaMemoryResponseSchema = z.object({ success: z.literal(true), id: z.string() });

const PersonaContextPostSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  status: z.string(),
  slotAt: z.string().nullable(),
  publishedAt: z.string().nullable(),
  views: z.number().nullable(),
  likes: z.number().nullable(),
  comments: z.number().nullable(),
  description: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  thumbnailTags: ThumbnailTagsSchema.nullable(),
  spokenText: z.string().nullable(),
  scriptMismatch: z.boolean().nullable(),
  averageViewPercentage: z.number().nullable(),
  viewsLift: z.number().nullable(),
});

export type PersonaContextPost = z.infer<typeof PersonaContextPostSchema>;

export const PersonaContextResponseSchema = z.object({
  success: z.literal(true),
  persona: z.object({ id: z.string(), name: z.string() }),
  bible: PersonaBibleSchema.nullable(),
  bibleUpdatedAt: z.string().nullable(),
  memories: z.array(PersonaMemorySchema),
  recentPosts: z.array(PersonaContextPostSchema),
});

export const listPersonaMemories = defineEndpoint({
  method: 'GET',
  path: '/api/persona/memory',
  query: ListPersonaMemoriesQuerySchema,
  response: ListPersonaMemoriesResponseSchema,
});

export const addPersonaMemory = defineEndpoint({
  method: 'POST',
  path: '/api/persona/memory',
  body: AddPersonaMemoryBodySchema,
  response: MemoryResponseSchema,
});

export const updatePersonaMemory = defineEndpoint({
  method: 'PATCH',
  path: '/api/persona/memory/:id',
  body: UpdatePersonaMemoryBodySchema,
  response: MemoryResponseSchema,
});

export const deletePersonaMemory = defineEndpoint({
  method: 'DELETE',
  path: '/api/persona/memory/:id',
  response: DeletePersonaMemoryResponseSchema,
});

export const getPersonaContext = defineEndpoint({
  method: 'GET',
  path: '/api/persona/context',
  response: PersonaContextResponseSchema,
});
