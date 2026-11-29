import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';
import { UUID } from './metrics.js';
import { SceneSchema } from './persona-identity-card.js';

import {
  VIDEO_SCRIPT_BODY_MAX,
  VIDEO_SCRIPT_DECISIONS,
  VIDEO_SCRIPT_HOOK_MAX,
  VIDEO_SCRIPT_NOTE_MAX,
  VIDEO_SCRIPT_STATUSES,
  VIDEO_SCRIPT_TITLE_MAX,
} from './video-scripts-limits.js';

export * from './video-scripts-limits.js';

export type VideoScriptStatus = (typeof VIDEO_SCRIPT_STATUSES)[number];

const id = z.string().regex(UUID, 'must be a UUID');

function boundedText(max: number): z.ZodString {
  return z.string().trim().min(1).max(max);
}

export const CreateVideoScriptBodySchema = z.strictObject({
  personaId: id,
  promptVersionId: id.optional(),
  title: boundedText(VIDEO_SCRIPT_TITLE_MAX),
  hook: boundedText(VIDEO_SCRIPT_HOOK_MAX),
  body: boundedText(VIDEO_SCRIPT_BODY_MAX),
  scene: SceneSchema,
});

export const ListVideoScriptsQuerySchema = z.strictObject({
  status: z.enum(VIDEO_SCRIPT_STATUSES).optional(),
  personaId: id.optional(),
});

export const ReviewVideoScriptBodySchema = z.strictObject({
  decision: z.enum(VIDEO_SCRIPT_DECISIONS),
  note: boundedText(VIDEO_SCRIPT_NOTE_MAX).optional(),
});

export const ReleaseVideoScriptBodySchema = z.strictObject({
  note: boundedText(VIDEO_SCRIPT_NOTE_MAX).optional(),
});

export const ClaimVideoScriptBodySchema = z.strictObject({
  personaId: id.optional(),
});

export const VideoScriptSchema = z.object({
  id: z.string(),
  personaId: z.string(),
  promptVersionId: z.string().nullable(),
  title: z.string(),
  hook: z.string(),
  body: z.string(),
  scene: SceneSchema,
  status: z.enum(VIDEO_SCRIPT_STATUSES),
  reviewNote: z.string().nullable(),
  createdAt: z.string(),
  reviewedAt: z.string().nullable(),
  claimedAt: z.string().nullable(),
});
export type VideoScript = z.infer<typeof VideoScriptSchema>;

export const VideoScriptDetailSchema = VideoScriptSchema.extend({
  imagePrompt: z.string().nullable(),
});
export type VideoScriptDetail = z.infer<typeof VideoScriptDetailSchema>;

const VideoScriptResponseSchema = z.object({
  success: z.literal(true),
  script: VideoScriptSchema,
});

export const ListVideoScriptsResponseSchema = z.object({
  success: z.literal(true),
  scripts: z.array(VideoScriptSchema),
  truncated: z.boolean(),
});

export const GetVideoScriptResponseSchema = z.object({
  success: z.literal(true),
  script: VideoScriptDetailSchema,
});

export const ClaimVideoScriptResponseSchema = z.object({
  success: z.literal(true),
  script: VideoScriptDetailSchema.nullable(),
});

export const listVideoScripts = defineEndpoint({
  method: 'GET',
  path: '/api/scripts',
  query: ListVideoScriptsQuerySchema,
  response: ListVideoScriptsResponseSchema,
});

export const createVideoScript = defineEndpoint({
  method: 'POST',
  path: '/api/scripts',
  body: CreateVideoScriptBodySchema,
  response: VideoScriptResponseSchema,
});

export const getVideoScript = defineEndpoint({
  method: 'GET',
  path: '/api/scripts/:id',
  response: GetVideoScriptResponseSchema,
});

export const reviewVideoScript = defineEndpoint({
  method: 'POST',
  path: '/api/scripts/:id/review',
  body: ReviewVideoScriptBodySchema,
  response: VideoScriptResponseSchema,
});

export const releaseVideoScript = defineEndpoint({
  method: 'POST',
  path: '/api/scripts/:id/release',
  body: ReleaseVideoScriptBodySchema,
  response: VideoScriptResponseSchema,
});

export const claimVideoScript = defineEndpoint({
  method: 'POST',
  path: '/api/scripts/claim',
  body: ClaimVideoScriptBodySchema,
  response: ClaimVideoScriptResponseSchema,
});
