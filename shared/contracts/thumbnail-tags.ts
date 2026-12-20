import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';
import {
  THUMBNAIL_BACKGROUNDS,
  THUMBNAIL_EXPRESSIONS,
  THUMBNAIL_FACES,
  THUMBNAIL_TAG_SOURCES,
  THUMBNAIL_TAGS_RULE,
  THUMBNAIL_TEXT_LENGTHS,
} from './thumbnail-tags-vocabulary.js';

export * from './thumbnail-tags-vocabulary.js';

export const ThumbnailTagsSchema = z
  .strictObject({
    face: z.enum(THUMBNAIL_FACES),
    expression: z.enum(THUMBNAIL_EXPRESSIONS),
    text: z.enum(THUMBNAIL_TEXT_LENGTHS),
    arrow: z.boolean(),
    xMark: z.boolean(),
    circle: z.boolean(),
    background: z.enum(THUMBNAIL_BACKGROUNDS),
  })
  .refine((tags) => (tags.face === 'none') === (tags.expression === 'none'), {
    message: THUMBNAIL_TAGS_RULE,
    path: ['expression'],
  });

export type ThumbnailTags = z.infer<typeof ThumbnailTagsSchema>;

export const PostThumbnailTagsSchema = z.object({
  tags: ThumbnailTagsSchema,
  source: z.enum(THUMBNAIL_TAG_SOURCES),
  updatedAt: z.string(),
});

export type PostThumbnailTags = z.infer<typeof PostThumbnailTagsSchema>;

export const SetThumbnailTagsBodySchema = z.strictObject({ tags: ThumbnailTagsSchema });

export const setThumbnailTags = defineEndpoint({
  method: 'PUT',
  path: '/api/posts/:id/thumbnail-tags',
  body: SetThumbnailTagsBodySchema,
  response: z.object({ success: z.literal(true), thumbnailTags: PostThumbnailTagsSchema }),
});
