import { z } from 'zod';

import { defineEndpoint } from './endpoint.js';
import { UUID } from './metrics.js';
import { SceneSchema } from './persona-identity-card.js';

import {
  VIDEO_SCRIPT_BODY_MAX,
  VIDEO_SCRIPT_DECISIONS,
  VIDEO_SCRIPT_HOOK_MAX,
  VIDEO_SCRIPT_NOTE_MAX,
  VIDEO_SCRIPT_SOURCE_EXCERPT_MAX,
  VIDEO_SCRIPT_SOURCE_EXCERPT_MIN,
  VIDEO_SCRIPT_SOURCE_TITLE_MAX,
  VIDEO_SCRIPT_SOURCE_URL_MAX,
  VIDEO_SCRIPT_SOURCES_MAX,
  VIDEO_SCRIPT_STATUSES,
  VIDEO_SCRIPT_TITLE_MAX,
} from './video-scripts-limits.js';

export * from './video-scripts-limits.js';

export type VideoScriptStatus = (typeof VIDEO_SCRIPT_STATUSES)[number];

const id = z.string().regex(UUID, 'must be a UUID');

function boundedText(max: number): z.ZodString {
  return z.string().trim().min(1).max(max);
}

function isPlainHttpsUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const parsed = new URL(value);
  return parsed.protocol === 'https:' && parsed.username === '' && parsed.password === '';
}

export const VideoScriptSourceSchema = z.strictObject({
  url: z
    .string()
    .trim()
    .max(VIDEO_SCRIPT_SOURCE_URL_MAX)
    .refine(isPlainHttpsUrl, 'must be an https URL without a user name or password'),
  title: boundedText(VIDEO_SCRIPT_SOURCE_TITLE_MAX),
  excerpt: z.string().trim().min(VIDEO_SCRIPT_SOURCE_EXCERPT_MIN).max(VIDEO_SCRIPT_SOURCE_EXCERPT_MAX),
});
export type VideoScriptSource = z.infer<typeof VideoScriptSourceSchema>;

export const CreateVideoScriptBodySchema = z.strictObject({
  personaId: id,
  promptVersionId: id.optional(),
  title: boundedText(VIDEO_SCRIPT_TITLE_MAX),
  hook: boundedText(VIDEO_SCRIPT_HOOK_MAX),
  body: boundedText(VIDEO_SCRIPT_BODY_MAX),
  scene: SceneSchema,
  sources: z.array(VideoScriptSourceSchema).min(1).max(VIDEO_SCRIPT_SOURCES_MAX),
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

const VideoScriptSchema = z.object({
  id: z.string(),
  personaId: z.string(),
  promptVersionId: z.string().nullable(),
  title: z.string(),
  hook: z.string(),
  body: z.string(),
  scene: SceneSchema,
  sources: z.array(VideoScriptSourceSchema),
  sourcesVerifiedAt: z.string().nullable(),
  status: z.enum(VIDEO_SCRIPT_STATUSES),
  reviewNote: z.string().nullable(),
  createdAt: z.string(),
  reviewedAt: z.string().nullable(),
  claimedAt: z.string().nullable(),
});
export type VideoScript = z.infer<typeof VideoScriptSchema>;

const VideoScriptDetailSchema = VideoScriptSchema.extend({
  imagePrompt: z.string().nullable(),
});
export type VideoScriptDetail = z.infer<typeof VideoScriptDetailSchema>;

const VideoScriptResponseSchema = z.object({
  success: z.literal(true),
  script: VideoScriptSchema,
});

const ListVideoScriptsResponseSchema = z.object({
  success: z.literal(true),
  scripts: z.array(VideoScriptSchema),
  truncated: z.boolean(),
});

const GetVideoScriptResponseSchema = z.object({
  success: z.literal(true),
  script: VideoScriptDetailSchema,
});

const ClaimVideoScriptResponseSchema = z.object({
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
