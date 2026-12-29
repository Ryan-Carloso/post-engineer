import { z } from 'zod';
import { MAX_PUBLISH_IMAGE_MB } from './limits.js';
import { YOUTUBE_THUMBNAIL_MAX_MB } from './contracts/thumbnail.js';
import { PublishVideoDirectShape } from './publish-direct-shape.js';
import { FIRST_COMMENT_MAX_LENGTH } from './contracts/first-comment.js';
import { PromptRefSchema } from './contracts/prompt-ref.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PublishExistingShape = {
  mediaKind: z
    .enum(['upload', 'image', 'text'])
    .describe('upload = completed upload (uploadId); image = local JPEG/PNG (imagePath); text = no media for text-only networks like Blogger (title and description are the post).'),
  uploadId: z
    .string()
    .regex(UUID_PATTERN, 'uploadId must be a UUID')
    .optional()
    .describe('mediaKind upload: the uploadId from create_upload + complete_upload. Single-use: publish it to every network in this one call.'),
  uploadIds: z
    .array(z.string().regex(UUID_PATTERN, 'uploadIds entries must be UUIDs'))
    .min(2, 'uploadIds needs at least two images; a single image is just uploadId.')
    .max(10, 'uploadIds accepts at most 10 images.')
    .optional()
    .describe('mediaKind upload, carousel only: the ordered uploadIds of 2-10 completed JPEG/PNG uploads, the first equal to uploadId. The post publishes as ONE carousel where the network supports it (Instagram, Facebook, Threads, LinkedIn, Bluesky, Tumblr, Mastodon); other image networks take the first image. Videos cannot be part of a carousel.'),
  imagePaths: z
    .array(z.string().min(1, 'imagePaths entries must be local paths'))
    .min(2, 'imagePaths needs at least two images; a single image is just imagePath.')
    .max(10, 'imagePaths accepts at most 10 images.')
    .optional()
    .describe('mediaKind image, carousel only: ordered local paths of 2-10 JPEG/PNG images (max 8 MB each). Each is uploaded, then the post publishes as ONE carousel where the network supports it; other image networks take the first image.'),
  imagePath: z
    .string()
    .min(1, 'imagePath is required')
    .optional()
    .describe(`mediaKind image: local path of the JPEG or PNG (max ${MAX_PUBLISH_IMAGE_MB} MB).`),
  accounts: z
    .array(z.string().min(1))
    .min(1, 'Provide at least one account')
    .optional()
    .describe("Accounts to publish to, each an account name or id from accounts (action: list); the network is read from the account, so one call can reach several networks. Omit to use the persona's bound publishing accounts."),
  title: z
    .string({ error: 'title is required: the post title every network shows' })
    .min(1, 'title is required')
    .max(100, 'title must be at most 100 characters')
    .describe('The title (required; YouTube/Fanvue/WordPress/Blogger/Ghost/Pinterest show it).'),
  description: z
    .string({ error: 'description is required: the post text. It is also the caption; caption only overrides the caption networks' })
    .min(1, 'description is required')
    .max(5000, 'description must be at most 5000 characters')
    .describe('The post text: video description, Ghost HTML paragraphs, Blogger HTML body, or captions (Instagram, Bluesky, LinkedIn, Threads, Facebook, 3Speak, Tumblr). Required; caption overrides captions.'),
  caption: z
    .string()
    .min(1)
    .optional()
    .describe('Optional: a different text for the caption networks. Omit to use description.'),
  personaId: z
    .string()
    .trim()
    .regex(UUID_PATTERN, 'personaId is required: publish under a persona.')
    .describe('Required: the persona id this post goes out under. Accounts must be bound to this persona.'),
  mode: z
    .enum(['asap', 'scheduled'])
    .describe("Required. 'asap' publishes now; 'scheduled' publishes once at publishAt."),
  publishAt: z
    .string()
    .refine((value) => !Number.isNaN(Date.parse(value)), {
      message: 'publishAt must be an ISO datetime (e.g. "2026-12-01T20:00:00")',
    })
    .optional()
    .describe("mode scheduled: when to publish, 3h-30d ahead. Wall-clock in timezone (e.g. \"2026-12-01T20:00:00\"), or with an offset."),
  timezone: z.string().min(1).default('UTC').describe('IANA timezone for a publishAt without an offset. Defaults to UTC.'),
  scheduleMode: z
    .enum(['site'])
    .optional()
    .describe('scheduled only, optional: always site, uploaded at publishAt; native rejected.'),
  tags: PublishVideoDirectShape.tags.describe('YouTube only: required with mode asap (scheduled derives them from the title).'),
  privacyStatus: PublishVideoDirectShape.privacyStatus.describe('YouTube only: required with mode asap.'),
  boardId: PublishVideoDirectShape.boardId,
  firstComment: z
    .string()
    .trim()
    .min(1, 'firstComment is required')
    .max(FIRST_COMMENT_MAX_LENGTH, `firstComment must be at most ${FIRST_COMMENT_MAX_LENGTH} characters`)
    .optional()
    .describe('Required when a target network posts a first comment (checked against resolved accounts and persona defaults); omit for non-comment networks. Posted right after the post goes live.'),
  promptVersionId: z
    .string()
    .regex(UUID_PATTERN, 'promptVersionId must be a UUID')
    .optional()
    .describe('mode scheduled only: legacy prompt version UUID; prefer promptRef. Never with promptRef, skillPath or noPrompt.'),
  promptRef: PromptRefSchema.optional().describe(
    'Attribution from the skill metadata you followed: official:<slug>@sha256:<64hex> or local:<slug>@sha256:<64hex>. Use skillPath on local stdio to hash a skill directory at use time. Never with promptVersionId, skillPath or noPrompt.',
  ),
  skillPath: z
    .string()
    .min(1, 'skillPath is required')
    .optional()
    .describe('Local stdio only: path to the SKILL.md you followed; the server reads and hashes the skill directory to freeze promptRef on the post. Never with promptRef or promptVersionId.'),
  thumbnailUploadId: z
    .string()
    .regex(UUID_PATTERN, 'thumbnailUploadId must be a UUID')
    .optional()
    .describe(`YouTube only, with mediaKind upload: a completed JPEG or PNG upload (create_upload + complete_upload, max ${YOUTUBE_THUMBNAIL_MAX_MB} MB, 16:9, 1280x720 recommended) set as the video's custom thumbnail once it is live. Single use, like the video upload: upload one per post. The call is rejected without a YouTube account. YouTube needs a verified channel for custom thumbnails: when it refuses, the video stays live and the result carries a THUMBNAIL_ warning.`),
  scriptId: z
    .string()
    .regex(UUID_PATTERN, 'scriptId must be a UUID')
    .optional()
    .describe('With mediaKind upload: the script id returned by scripts_write (action: next) when you claimed the script for this video. The post is linked to that script and the script moves to used once the post publishes. Omit for a video that was not made from a claimed script: the server never guesses a script.'),
  experimentAssignmentId: z
    .string()
    .regex(UUID_PATTERN, 'experimentAssignmentId must be a UUID')
    .optional()
    .describe('mode scheduled: assignmentId from experiments_write (action: next_variant); needs youtube with the test\'s account.'),
  noPrompt: z
    .boolean()
    .optional()
    .describe('Optional: pass true to record that this post was written without a skill. promptRef is what experiments (action: results) compares; a scheduled post that names neither is recorded as noPrompt, and mode asap never takes a promptRef, skillPath or promptVersionId.'),
  idempotencyKey: z
    .string()
    .min(1)
    .optional()
    .describe('Retry a timed-out call with the SAME key: the server returns the original result (the schedule or posts already published per account) instead of publishing again. Omitted: generated per call.'),
};

const { imagePath: _imagePath, imagePaths: _imagePaths, skillPath: _skillPath, mediaKind: _mediaKind, ...remoteFields } = PublishExistingShape;

export const PublishExistingRemoteShape = {
  mediaKind: PublishExistingShape.mediaKind.describe(
    'upload = completed upload (uploadId); text = no media, for text-only networks such as Blogger; no image on a remote server — use create_upload → PUT → complete_upload and mediaKind upload.',
  ),
  ...remoteFields,
};

type PublishExistingValue = z.infer<z.ZodObject<typeof PublishExistingShape>>;

function refineMedia(value: PublishExistingValue, ctx: z.RefinementCtx): void {
  if (value.mediaKind === 'upload' && value.uploadId === undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['uploadId'], message: 'uploadId is required when mediaKind is upload.' });
  }
  if (value.mediaKind === 'image' && value.imagePath === undefined && value.imagePaths === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['imagePath'],
      message: 'mediaKind image needs imagePath (a local JPEG or PNG). On a remote server, upload the image with create_upload → PUT → complete_upload and publish it as mediaKind upload.',
    });
  }
  refineCarousel(value, ctx);
}

function refineCarousel(value: PublishExistingValue, ctx: z.RefinementCtx): void {
  if (value.imagePath !== undefined && value.imagePaths !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['imagePaths'], message: 'Pass imagePath for one image or imagePaths for a carousel, not both.' });
  }
  if (value.uploadIds !== undefined && value.mediaKind !== 'upload') {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['uploadIds'], message: 'uploadIds only applies to mediaKind upload; for local files use imagePaths with mediaKind image.' });
  }
  if (value.imagePaths !== undefined && value.mediaKind !== 'image') {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['imagePaths'], message: 'imagePaths only applies to mediaKind image; for completed uploads use uploadIds with mediaKind upload.' });
  }
  refineCarouselIds(value, ctx);
}

function refineCarouselIds(value: PublishExistingValue, ctx: z.RefinementCtx): void {
  if (value.uploadIds !== undefined && value.uploadId !== undefined) {
    const lowered = value.uploadIds.map((id) => id.toLowerCase());
    if (new Set(lowered).size !== lowered.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['uploadIds'], message: 'uploadIds must not repeat an upload: each image can appear once in a carousel.' });
    }
    if (lowered[0] !== value.uploadId.toLowerCase()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['uploadIds'], message: 'uploadIds must start with uploadId: the first image is the post primary media.' });
    }
  }
  const isCarousel = value.uploadIds !== undefined || value.imagePaths !== undefined;
  if (isCarousel && value.thumbnailUploadId !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['thumbnailUploadId'], message: 'thumbnailUploadId is for a single video; a carousel of images takes no thumbnail.' });
  }
  if (isCarousel && value.scriptId !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['scriptId'], message: 'scriptId links a single video to its script; a carousel of images takes no scriptId.' });
  }
}

function refineSchedule(value: PublishExistingValue, ctx: z.RefinementCtx): void {
  if (value.mode === 'scheduled' && value.publishAt === undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['publishAt'], message: 'publishAt is required when mode is scheduled.' });
  }
  if (value.mode === 'asap' && value.scheduleMode !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['scheduleMode'], message: "scheduleMode must not be set when mode is asap: asap publishes now. Use mode 'scheduled' with scheduleMode 'site' to hold the post here until publishAt." });
  }
  if (value.mode === 'asap' && value.publishAt !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['publishAt'], message: "publishAt must not be set when mode is asap: asap publishes now. Use mode 'scheduled' to publish later." });
  }
}

function refinePromptAttribution(value: PublishExistingValue, ctx: z.RefinementCtx): void {
  if (value.mode === 'asap' && value.promptRef !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['promptRef'], message: 'promptRef only applies to scheduled posts: mode asap has no slot to measure.' });
  }
  if (value.mode === 'asap' && value.promptVersionId !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['promptVersionId'], message: 'promptVersionId only applies to scheduled posts: mode asap has no slot to measure.' });
  }
  if (value.mode === 'asap' && value.skillPath !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['skillPath'], message: 'skillPath only applies to scheduled posts: mode asap has no slot to measure.' });
  }
  const namedPrompt = [value.promptRef, value.promptVersionId, value.skillPath].filter((entry) => entry !== undefined).length;
  if (namedPrompt > 1) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['promptRef'], message: 'Pass one prompt attribution only: promptRef, promptVersionId or skillPath.' });
  }
  if (value.noPrompt === true && namedPrompt > 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['noPrompt'], message: 'Pass noPrompt or a prompt reference, not both.' });
  }
}

export const PublishExistingSchema = z
  .object(PublishExistingShape)
  .strict()
  .superRefine((value, ctx) => {
    refineMedia(value, ctx);
    refineSchedule(value, ctx);
    refinePromptAttribution(value, ctx);
  });

export type PublishExistingArgs = z.infer<typeof PublishExistingSchema>;
