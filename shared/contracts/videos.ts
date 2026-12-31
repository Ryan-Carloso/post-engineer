import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';
import { UUID } from './metrics.js';
import { COMMENT_PROVIDERS, SOCIAL_PROVIDERS } from './providers.js';
import {
  PUBLISH_BOARD_ID_MAX_LENGTH,
  PUBLISH_CAPTION_MAX_LENGTH,
  PUBLISH_DESCRIPTION_MAX_LENGTH,
  PUBLISH_PRIVACY_STATUS_MAX_LENGTH,
  PUBLISH_TITLE_MAX_LENGTH,
  publishAccountIdsLimitError,
  publishTagsLimitError,
} from './publish-limits.js';
import { MAX_IMAGE_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_BYTES, PERSONA_PHOTO_CONTENT_TYPES, UPLOAD_CONTENT_TYPES, VIDEO_TOO_LARGE_MESSAGE, UPLOAD_CONTENT_TYPE_MESSAGE, isImageUploadContentType } from './upload-types.js';

export const MAX_REPORTED_ISSUES = 20;

export * from './upload-types.js';

export const MintVideoUploadBodySchema = z.object({
  contentType: z.enum(UPLOAD_CONTENT_TYPES, {
    error: () => UPLOAD_CONTENT_TYPE_MESSAGE,
  }),
  sizeBytes: z.number({ error: (issue) => (issue.code === 'invalid_type' ? 'sizeBytes must be a positive integer.' : undefined) }).int('sizeBytes must be a positive integer.').positive('sizeBytes must be a positive integer.').max(MAX_VIDEO_UPLOAD_BYTES, VIDEO_TOO_LARGE_MESSAGE),
}).refine((body) => !isImageUploadContentType(body.contentType) || body.sizeBytes <= MAX_IMAGE_UPLOAD_BYTES, {
  message: 'Image is too large. Maximum is 8 MB.',
  path: ['sizeBytes'],
});

export const MintVideoUploadResponseSchema = z.object({
  success: z.literal(true),
  uploadId: z.string(),
  signedUrl: z.string(),
  token: z.string(),
  storagePath: z.string(),
  expiresAt: z.string(),
  maxBytes: z.number(),
});

export const CompleteVideoUploadResponseSchema = z.object({ success: z.literal(true), uploadId: z.string(), status: z.literal('ready'), contentType: z.enum([...UPLOAD_CONTENT_TYPES, ...PERSONA_PHOTO_CONTENT_TYPES]), sizeBytes: z.number() });

function optionalContractString(field: string, maxLength?: number) {
  const schema = z.string({ error: () => `${field} must be a string.` }).optional();
  if (maxLength === undefined) return schema;
  return schema.refine((value) => value === undefined || value.length <= maxLength, {
    message: `${field} must be at most ${maxLength} characters.`,
  });
}

const PublishByIdBodySchema = z.object({
  personaId: z
    .string({ error: () => 'personaId is required: publish under a persona.' })
    .refine((value) => UUID.test(value.trim()), {
      message: 'personaId is required: publish under a persona.',
    }),
  uploadId: z
    .string({
      error: () => 'uploadId must be the id returned by the signed-upload mint step.',
    })
    .refine((value) => UUID.test(value), {
      message: 'uploadId must be the id returned by the signed-upload mint step.',
    }),
  provider: z.enum(SOCIAL_PROVIDERS, {
    error: () => 'provider is invalid.',
  }),
  accountIds: z
    .array(
      z.string({
        error: () => 'At least one account ID is required.',
      }),
    )
    .min(1, 'At least one account ID is required.')
    .superRefine((ids, ctx) => {
      if (ids.some((id) => id.trim() === '')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'At least one account ID is required.',
        });
        return;
      }
      const error = publishAccountIdsLimitError('accountIds', ids);
      if (error !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: error,
        });
      }
    }),
  tags: z
    .array(
      z.string({
        error: () => 'tags must be a list of strings.',
      }),
      {
        error: () => 'tags must be a list of strings.',
      },
    )
    .superRefine((tags, ctx) => {
      const error = publishTagsLimitError('tags', tags);
      if (error !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: error,
        });
      }
    })
    .optional(),
  title: optionalContractString('title', PUBLISH_TITLE_MAX_LENGTH),
  description: optionalContractString('description', PUBLISH_DESCRIPTION_MAX_LENGTH),
  privacyStatus: optionalContractString('privacyStatus', PUBLISH_PRIVACY_STATUS_MAX_LENGTH),
  caption: optionalContractString('caption', PUBLISH_CAPTION_MAX_LENGTH),
  boardId: optionalContractString('boardId', PUBLISH_BOARD_ID_MAX_LENGTH),
  firstComment: optionalContractString('firstComment'),
}).superRefine((body, ctx) => {
  if (
    (COMMENT_PROVIDERS as readonly string[]).includes(body.provider) &&
    (body.firstComment === undefined || body.firstComment.trim() === '')
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['firstComment'],
      message: 'firstComment is required: the selected network posts a first comment.',
    });
  }
});

export const mintVideoUpload = defineEndpoint({
  method: 'POST',
  path: '/api/videos/upload-url',
  body: MintVideoUploadBodySchema,
  response: MintVideoUploadResponseSchema,
});

export const completeVideoUpload = defineEndpoint({
  method: 'POST',
  path: '/api/videos/uploads/:uploadId/complete',
  response: CompleteVideoUploadResponseSchema,
});

export const PublishByIdResponseSchema = z.object({
  success: z.literal(true),
  status: z.literal('queued'),
  provider: z.enum(SOCIAL_PROVIDERS),
  slot: z.object({
    id: z.string(),
    slotAt: z.string(),
    status: z.literal('ready'),
  }),
  logId: z.string(),
});

export const publishUploadedVideo = defineEndpoint({
  method: 'POST',
  path: '/api/videos/publish-by-id',
  body: PublishByIdBodySchema,
  response: PublishByIdResponseSchema,
});
