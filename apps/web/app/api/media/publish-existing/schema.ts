import { z } from 'zod';

import { detectMagicMimeType } from '@/lib/media/magic-bytes';
import { checkFirstComment } from '@/lib/contracts/first-comment';
import { IMAGE_PROVIDERS, isImageProvider } from '@/lib/contracts/providers';
import { FIRST_COMMENT_MAX_LENGTH } from '@/lib/contracts/first-comment';
import { MAX_IMAGE_UPLOAD_BYTES } from '@/lib/contracts/videos';
import { RELATED_LINK_RESERVE } from '@/lib/publisher/related-link';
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

const DESCRIPTION_MAX_LENGTH = 5000;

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
    description: z.string().max(DESCRIPTION_MAX_LENGTH, `description must be at most ${DESCRIPTION_MAX_LENGTH} characters.`),
    personaId: z.string().optional(),
    publishing: PublishingSchema,
    tags: z.array(z.string()).optional(),
    privacyStatus: z.string().optional(),
    caption: z.string().optional(),
    firstComment: z.string().nullable().optional(),
    promptVersionId: z.string().regex(UUID_PATTERN, 'promptVersionId must be a UUID.').optional(),
    relatedPostId: z.string().regex(UUID_PATTERN, 'relatedPostId must be a UUID.').optional(),
    idempotencyKey: z.string().optional(),
  })
  .strict();

type PublishExistingMediaInput = z.infer<typeof MediaSchema>;

export interface PublishExistingRequest {
  media: PublishExistingMediaInput;
  title: string;
  description: string;
  personaId: string | null;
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
  relatedPostId?: string;
  idempotencyKey: string | undefined;
}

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

function relatedPostIssues(
  input: z.infer<typeof BodySchema>,
  mode: 'scheduled' | 'asap',
  firstComment: ReturnType<typeof checkFirstComment>,
): ValidationIssue[] {
  if (mode === 'asap') {
    return [invalid('relatedPostId only applies to scheduled posts: the short waits for the long video to publish.', 'relatedPostId')];
  }
  const issues: ValidationIssue[] = [];
  const descriptionLimit = DESCRIPTION_MAX_LENGTH - RELATED_LINK_RESERVE;
  if (input.description.trim().length > descriptionLimit) {
    issues.push(invalid(`description must be at most ${descriptionLimit} characters when relatedPostId is set: the long video link is appended.`, 'description'));
  }
  const commentLimit = FIRST_COMMENT_MAX_LENGTH - RELATED_LINK_RESERVE;
  if (firstComment.ok && firstComment.value !== null && firstComment.value.length > commentLimit) {
    issues.push(invalid(`firstComment must be at most ${commentLimit} characters when relatedPostId is set: the long video link is appended.`, 'firstComment'));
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

  if (input.relatedPostId !== undefined) {
    issues.push(...relatedPostIssues(input, mode, firstComment));
  }

  const youtubeAsap = mode === 'asap' && providers.ok && providers.value.includes('youtube');
  if (youtubeAsap && (input.tags === undefined || input.tags.length === 0)) {
    issues.push(invalid('Video tags are required', 'tags'));
  }
  if ((youtubeAsap || input.privacyStatus !== undefined) && !isPrivacyStatus(input.privacyStatus)) {
    issues.push(invalid('Invalid privacy status. Use "public", "private" or "unlisted"', 'privacyStatus'));
  }

  if (issues.length > 0 || !title.ok || !description.ok || !providers.ok || !board.ok || !firstComment.ok) {
    return { ok: false, issues };
  }
  return {
    ok: true,
    value: {
      media: input.media,
      title: title.value,
      description: description.value,
      personaId: input.personaId?.trim() ? input.personaId.trim() : null,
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
      relatedPostId: input.relatedPostId,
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

export function imageProvidersIssue(providers: readonly string[]): ValidationIssue | null {
  const videoOnly = providers.filter((provider) => !isImageProvider(provider));
  if (videoOnly.length === 0) return null;
  return invalid(
    `Images can be published to ${IMAGE_PROVIDERS.join(', ')} only; ${videoOnly.join(', ')} take${videoOnly.length === 1 ? 's' : ''} video.`,
    'publishing.providers',
  );
}
