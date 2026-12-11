import { z } from 'zod';

import { detectMagicMimeType } from '@/lib/media/magic-bytes';
import { checkFirstComment, type FirstCommentCheck } from '@/lib/contracts/first-comment';
import { IMAGE_PROVIDERS, isCommentProvider, isImageProvider } from '@/lib/contracts/providers';
import { MAX_IMAGE_UPLOAD_BYTES } from '@/lib/contracts/videos';
import { isPrivacyStatus } from '@/lib/types';
import { resolveTitle } from './request-title';
import {
  validatePinterestBoard,
  validateProviders,
  type Provider,
} from './providers-validation';
import {
  invalid,
  type Checked,
  type ValidationIssue,
} from './validation-issues';

export const IMAGE_MAX_BYTES = MAX_IMAGE_UPLOAD_BYTES;

export const SCHEDULED_MEDIA_KINDS = ['upload', 'image'] as const;
export type ScheduledMediaKind = (typeof SCHEDULED_MEDIA_KINDS)[number];

const IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png'] as const;
export type ImageContentType = (typeof IMAGE_CONTENT_TYPES)[number];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MediaSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upload'), uploadId: z.string().regex(UUID_PATTERN, 'uploadId must be a UUID.') }).strict(),
  z
    .object({
      kind: z.literal('image'),
      imageData: z.string().min(1, 'imageData is required.'),
      contentType: z.enum(IMAGE_CONTENT_TYPES),
    })
    .strict(),
]);

const PublishingScheduleSchema = z
  .object({
    publishAt: z.string().min(1, 'publishing.schedule.publishAt is required.'),
    timezone: z.string().min(1, 'publishing.schedule.timezone is required.'),
  })
  .strict();

const PublishingSchema = z
  .object({
    mode: z.enum(['scheduled', 'asap']),
    providers: z.array(z.string()).min(1).max(10),
    accounts: z.record(z.string(), z.array(z.string())).optional(),
    schedule: PublishingScheduleSchema.optional(),
    pinterestBoardId: z.string().max(100).optional(),
  })
  .strict();

const BodySchema = z
  .object({
    media: MediaSchema,
    title: z.string().max(100, 'title must be at most 100 characters.'),
    description: z.string().max(5000, 'description must be at most 5000 characters.'),
    personaId: z.string({ error: () => 'personaId is required: publish under a persona.' }).regex(UUID_PATTERN, 'personaId must be a persona id.'),
    publishing: PublishingSchema,
    tags: z.array(z.string()).optional(),
    privacyStatus: z.string().optional(),
    caption: z.string().optional(),
    firstComment: z.string().nullable().optional(),
    promptVersionId: z.string().regex(UUID_PATTERN, 'promptVersionId must be a UUID.').optional(),
    thumbnailUploadId: z.string().regex(UUID_PATTERN, 'thumbnailUploadId must be a UUID.').optional(),
    scriptId: z.string().regex(UUID_PATTERN, 'scriptId must be a UUID.').optional(),
    idempotencyKey: z.string().optional(),
  })
  .strict();

type PublishExistingMediaInput = z.infer<typeof MediaSchema>;

export interface PublishExistingRequest {
  media: PublishExistingMediaInput;
  title: string;
  description: string;
  personaId: string;
  publishing: {
    mode: 'asap' | 'scheduled';
    providers: Provider[];
    accounts: Record<string, string[] | undefined> | undefined;
    schedule: { publishAt: string; timezone: string } | undefined;
    pinterestBoardId: string | null;
  };
  tags: string[] | undefined;
  privacyStatus: string | undefined;
  caption: string | undefined;
  firstComment: string | null;
  promptVersionId: string | undefined;
  thumbnailUploadId: string | undefined;
  scriptId?: string | undefined;
  idempotencyKey: string | undefined;
}

export type HeldPublishExistingRequest = Omit<PublishExistingRequest, 'personaId'> & {
  personaId: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => invalid(issue.message, issue.path.join('.') || undefined));
}

export function parsePublishExistingBody(body: unknown): Checked<z.infer<typeof BodySchema>> {
  if (!isRecord(body)) {
    return { ok: false, issues: [invalid('A JSON body is required.', undefined)] };
  }
  if (isRecord(body.media) && typeof body.media.kind === 'string') {
    const kind = body.media.kind;
    if (kind !== 'upload' && kind !== 'image') {
      return {
        ok: false,
        issues: [invalid('media.kind must be one of: upload, image.', 'media.kind')],
      };
    }
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return { ok: false, issues: toIssues(parsed.error) };
  return { ok: true, value: parsed.data };
}

function resolveDescription(description: string): Checked<string> {
  const trimmed = description.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      issues: [invalid('description must be a non-empty string: the publish copy for this video.', 'description')],
    };
  }
  return { ok: true, value: trimmed };
}

function firstCommentRequiredIssue(
  providers: Checked<Provider[]>,
  firstComment: FirstCommentCheck,
): ValidationIssue | null {
  if (!providers.ok || !firstComment.ok) return null;
  const needsOne = providers.value.some((provider) => isCommentProvider(provider));
  if (!needsOne || firstComment.value !== null) return null;
  return invalid('firstComment is required: the selected networks post a first comment.', 'firstComment');
}

function youtubeAsapMetadataIssues(
  input: z.infer<typeof BodySchema>,
  youtubeAsap: boolean,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const needsTags = youtubeAsap && (input.tags === undefined || input.tags.length === 0);
  if (needsTags) issues.push(invalid('Video tags are required', 'tags'));
  const needsPrivacy = youtubeAsap || input.privacyStatus !== undefined;
  if (needsPrivacy && !isPrivacyStatus(input.privacyStatus)) {
    issues.push(invalid('Invalid privacy status. Use "public", "private" or "unlisted"', 'privacyStatus'));
  }
  return issues;
}

export function checkPublishExistingSemantics(
  input: z.infer<typeof BodySchema>,
): Checked<PublishExistingRequest> {
  const issues: ValidationIssue[] = [];
  const title = resolveTitle(input.title);
  if (!title.ok) issues.push(...title.issues);
  const description = resolveDescription(input.description);
  if (!description.ok) issues.push(...description.issues);

  const firstComment = checkFirstComment(input.firstComment);
  if (!firstComment.ok) issues.push(invalid(firstComment.error, 'firstComment'));

  const providers = validateProviders(input.publishing.providers);
  if (!providers.ok) issues.push(...providers.issues);
  const firstCommentIssue = firstCommentRequiredIssue(providers, firstComment);
  if (firstCommentIssue !== null) issues.push(firstCommentIssue);
  const board = validatePinterestBoard(input.publishing.providers, input.publishing.pinterestBoardId);
  if (!board.ok) issues.push(...board.issues);

  const mode = input.publishing.mode;
  if (mode === 'asap' && input.publishing.schedule !== undefined) {
    issues.push(invalid("publishing.schedule must not be set when publishing.mode is 'asap'.", 'publishing.schedule'));
  }
  if (mode === 'scheduled' && input.publishing.schedule === undefined) {
    issues.push(invalid("publishing.schedule is required when publishing.mode is 'scheduled'.", 'publishing.schedule'));
  }

  if (input.media.kind === 'image' && providers.ok) {
    const issue = imageProvidersIssue(providers.value);
    if (issue !== null) issues.push(issue);
  }

  if (mode === 'asap' && input.promptVersionId !== undefined) {
    issues.push(invalid('promptVersionId only applies to scheduled posts: an immediate publish leaves no slot to measure.', 'promptVersionId'));
  }

  if (input.thumbnailUploadId !== undefined) {
    const issue = thumbnailIssue(input.media, input.thumbnailUploadId, input.publishing.providers);
    if (issue !== null) issues.push(issue);
  }

  if (input.scriptId !== undefined && input.media.kind !== 'upload') {
    issues.push(invalid('scriptId needs a video: use media.kind upload.', 'scriptId'));
  }

  const youtubeAsap = mode === 'asap' && providers.ok && providers.value.includes('youtube');
  issues.push(...youtubeAsapMetadataIssues(input, youtubeAsap));

  if (issues.length > 0 || !title.ok || !description.ok || !providers.ok || !board.ok || !firstComment.ok) {
    return { ok: false, issues };
  }
  return {
    ok: true,
    value: {
      media: input.media,
      title: title.value,
      description: description.value,
      personaId: input.personaId.trim(),
      publishing: {
        mode,
        providers: providers.value,
        accounts: input.publishing.accounts,
        schedule: input.publishing.schedule,
        pinterestBoardId: board.value,
      },
      tags: input.tags,
      privacyStatus: input.privacyStatus,
      caption: input.caption,
      firstComment: firstComment.value,
      promptVersionId: input.promptVersionId,
      thumbnailUploadId: input.thumbnailUploadId,
      scriptId: input.scriptId,
      idempotencyKey: input.idempotencyKey,
    },
  };
}

export function decodeImageMedia(media: {
  imageData: string;
  contentType: ImageContentType;
}): Checked<{ buffer: Buffer; contentType: ImageContentType }> {
  const { imageData, contentType } = media;
  const compact = imageData.replace(/\s/g, '');
  const buffer = compact.length > 0 && compact.length % 4 === 0 ? Buffer.from(compact, 'base64') : Buffer.alloc(0);
  if (compact.length === 0 || buffer.toString('base64') !== compact) {
    return { ok: false, issues: [invalid('media.imageData must be base64-encoded bytes.', 'media.imageData')] };
  }
  if (buffer.length === 0) {
    return { ok: false, issues: [invalid('media.imageData is empty.', 'media.imageData')] };
  }
  if (buffer.length > IMAGE_MAX_BYTES) {
    return {
      ok: false,
      issues: [invalid('Image is too large. Maximum is 8 MB.', 'media.imageData')],
    };
  }
  const detected = detectMagicMimeType(buffer);
  if (detected !== contentType) {
    return {
      ok: false,
      issues: [invalid('The image content does not match the declared content type.', 'media.imageData')],
    };
  }
  return { ok: true, value: { buffer, contentType } };
}

function thumbnailIssue(
  media: PublishExistingMediaInput,
  thumbnailUploadId: string,
  providers: readonly string[],
): ValidationIssue | null {
  if (!providers.includes('youtube')) {
    return invalid('thumbnailUploadId only applies to YouTube: add youtube to publishing.providers.', 'thumbnailUploadId');
  }
  if (media.kind !== 'upload') {
    return invalid('thumbnailUploadId needs a video: use media.kind upload.', 'thumbnailUploadId');
  }
  if (media.uploadId.toLowerCase() === thumbnailUploadId.toLowerCase()) {
    return invalid('thumbnailUploadId must be a different upload than the video.', 'thumbnailUploadId');
  }
  return null;
}

export function imageProvidersIssue(providers: readonly string[]): ValidationIssue | null {
  const videoOnly = providers.filter((provider) => !isImageProvider(provider));
  if (videoOnly.length === 0) return null;
  return invalid(
    `Images can be published to ${IMAGE_PROVIDERS.join(', ')} only; ${videoOnly.join(', ')} take${videoOnly.length === 1 ? 's' : ''} video.`,
    'publishing.providers',
  );
}
