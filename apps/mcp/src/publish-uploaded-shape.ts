import { z } from 'zod';
import { MAX_UPLOAD_VIDEO_BYTES, MAX_UPLOAD_VIDEO_MB } from './limits.js';
import {
  PublishAccountIdsSchema,
  PublishPersonaIdSchema,
  PublishVideoDirectShape,
  requireFirstCommentForProvider,
  requireProviderPublishFields,
} from './publish-direct-shape.js';
import { MAX_IMAGE_UPLOAD_BYTES, UPLOAD_CONTENT_TYPES } from './contracts/videos.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const CreateVideoUploadShape = {
  contentType: z
    .enum(UPLOAD_CONTENT_TYPES)
    .describe('The real type: video/mp4 (.mp4), video/quicktime (.mov), image/jpeg or image/png. The server verifies the bytes at completion.'),
  sizeBytes: z
    .number()
    .int()
    .min(1)
    .max(MAX_UPLOAD_VIDEO_BYTES)
    .describe(`Exact size in bytes (max ${MAX_UPLOAD_VIDEO_MB} MB video, ${MAX_IMAGE_UPLOAD_BYTES / (1024 * 1024)} MB image).`),
};

export const CreateVideoUploadSchema = z.object(CreateVideoUploadShape).strict();

export const CompleteVideoUploadShape = {
  uploadId: z
    .string()
    .regex(UUID_PATTERN, 'uploadId must be a UUID')
    .describe('The uploadId returned by publish_video (action: create_upload), after the bytes were PUT to its signedUrl.'),
};

export const CompleteVideoUploadSchema = z.object(CompleteVideoUploadShape).strict();

export const PublishUploadedVideoShape = {
  persona: PublishVideoDirectShape.persona,
  provider: PublishVideoDirectShape.provider,
  uploadId: z
    .string()
    .regex(UUID_PATTERN, 'uploadId must be a UUID')
    .describe('The uploadId of a completed signed upload (publish_video (action: create_upload) + publish_video (action: complete_upload)). Single-use: one publish consumes it.'),
  accounts: PublishVideoDirectShape.accounts,
  title: PublishVideoDirectShape.title,
  description: PublishVideoDirectShape.description,
  tags: PublishVideoDirectShape.tags,
  privacyStatus: PublishVideoDirectShape.privacyStatus,
  caption: PublishVideoDirectShape.caption,
  boardId: PublishVideoDirectShape.boardId,
  firstComment: PublishVideoDirectShape.firstComment,
};

const PublishUploadedVideoFields = {
  personaId: PublishPersonaIdSchema,
  provider: PublishUploadedVideoShape.provider,
  uploadId: PublishUploadedVideoShape.uploadId,
  accountIds: PublishAccountIdsSchema,
  title: PublishUploadedVideoShape.title,
  description: PublishUploadedVideoShape.description,
  tags: PublishUploadedVideoShape.tags,
  privacyStatus: PublishUploadedVideoShape.privacyStatus,
  caption: PublishUploadedVideoShape.caption,
  boardId: PublishUploadedVideoShape.boardId,
  firstComment: PublishUploadedVideoShape.firstComment,
};

export const PublishUploadedVideoSchema = z
  .object(PublishUploadedVideoFields)
  .strict()
  .superRefine(requireFirstCommentForProvider)
  .superRefine(requireProviderPublishFields);
