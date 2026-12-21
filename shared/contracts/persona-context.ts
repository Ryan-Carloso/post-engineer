import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';
import { ThumbnailTagsSchema } from './thumbnail-tags.js';

export * from './persona-context-limits.js';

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
  personalityMarkdown: z.string(),
  personalityUpdatedAt: z.string().nullable(),
  recentPosts: z.array(PersonaContextPostSchema),
});

export const getPersonaContext = defineEndpoint({
  method: 'GET',
  path: '/api/persona/context',
  response: PersonaContextResponseSchema,
});
