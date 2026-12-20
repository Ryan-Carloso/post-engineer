import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';

export const THUMBNAIL_FACES = ['real_person', 'persona', 'none'] as const;
export const THUMBNAIL_EXPRESSIONS = ['neutral', 'happy', 'surprised', 'angry', 'sad', 'none'] as const;
export const THUMBNAIL_TEXT_LENGTHS = ['none', 'short', 'long'] as const;
export const THUMBNAIL_BACKGROUNDS = ['dark', 'light', 'red', 'yellow', 'green', 'blue', 'mixed'] as const;
export const THUMBNAIL_TAG_FLAGS = ['arrow', 'xMark', 'circle'] as const;
export const THUMBNAIL_TAG_SOURCES = ['agent', 'owner'] as const;
export const THUMBNAIL_TAG_KEYS = ['face', 'expression', 'text', ...THUMBNAIL_TAG_FLAGS, 'background'] as const;

export type ThumbnailTagFlag = (typeof THUMBNAIL_TAG_FLAGS)[number];
export type ThumbnailTagSource = (typeof THUMBNAIL_TAG_SOURCES)[number];

export const THUMBNAIL_TAGS_RULE = 'expression must be none when face is none, and set when there is a face';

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
