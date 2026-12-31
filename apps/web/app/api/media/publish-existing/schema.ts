import { z } from 'zod';

import { checkFirstComment, type FirstCommentCheck } from '@/lib/contracts/first-comment';
import {
  PUBLISH_BOARD_ID_MAX_LENGTH,
  PUBLISH_CAPTION_MAX_LENGTH,
  PUBLISH_DESCRIPTION_MAX_LENGTH,
  PUBLISH_IDEMPOTENCY_KEY_MAX_LENGTH,
  PUBLISH_PRIVACY_STATUS_MAX_LENGTH,
  PUBLISH_TITLE_MAX_LENGTH,
  publishAccountIdsLimitError,
  publishTagsLimitError,
} from '@/lib/contracts/publish-limits';
import { IMAGE_PROVIDERS, isCommentProvider, providerSupportsMedia, isTextOnlyProvider, SOCIAL_PROVIDERS } from '@/lib/contracts/providers';
import { ScheduleModeSchema, type ScheduleMode } from '@/lib/contracts/schedule';
import { isPrivacyStatus } from '@/lib/types';
import { PromptRefSchema } from '@/lib/contracts/prompt-ref';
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

export const SCHEDULED_MEDIA_KINDS = ['upload', 'image', 'text'] as const;
export type ScheduledMediaKind = (typeof SCHEDULED_MEDIA_KINDS)[number];

const IMAGE_CONTENT_TYPES = ['image/jpeg', 'image/png'] as const;
export type ImageContentType = (typeof IMAGE_CONTENT_TYPES)[number];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MediaSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('upload'),
      uploadId: z.string().regex(UUID_PATTERN, 'uploadId must be a UUID.'),
      uploadIds: z
        .array(z.string().regex(UUID_PATTERN, 'uploadIds entries must be UUIDs.'))
        .min(1, 'uploadIds must not be empty.')
        .max(10, 'uploadIds accepts at most 10 images.')
        .optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('image'),
      imageData: z.string().min(1, 'imageData is required.'),
      contentType: z.enum(IMAGE_CONTENT_TYPES),
    })
    .strict(),
  z.object({ kind: z.literal('text') }).strict(),
]);

const PublishingScheduleSchema = z
  .object({
    publishAt: z.string().min(1, 'publishing.schedule.publishAt is required.'),
    timezone: z.string().min(1, 'publishing.schedule.timezone is required.'),
    scheduleMode: ScheduleModeSchema.optional(),
  })
  .strict();

const PublishAccountsSchema = z
  .record(z.string(), z.array(z.string()))
  .superRefine((accounts, ctx) => {
    for (const [provider, ids] of Object.entries(accounts)) {
      const field = `publishing.accounts.${provider}`;
      if (ids.some((id) => id.trim() === '')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [provider],
          message: `${field} entries must not be blank.`,
        });
        continue;
      }
      const limitError = publishAccountIdsLimitError(field, ids);
      if (limitError !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [provider],
          message: limitError,
        });
      }
    }
  });

const PublishingSchema = z
  .object({
    mode: z.enum(['scheduled', 'asap']),
    providers: z.array(z.string()).min(1).max(SOCIAL_PROVIDERS.length),
    accounts: PublishAccountsSchema.optional(),
    schedule: PublishingScheduleSchema.optional(),
    pinterestBoardId: z.string().max(
      PUBLISH_BOARD_ID_MAX_LENGTH,
      `publishing.pinterestBoardId must be at most ${PUBLISH_BOARD_ID_MAX_LENGTH} characters.`,
    ).optional(),
  })
  .strict();

const BodySchema = z
  .object({
    media: MediaSchema,
    title: z.string().max(
      PUBLISH_TITLE_MAX_LENGTH,
      `title must be at most ${PUBLISH_TITLE_MAX_LENGTH} characters.`,
    ),
    description: z.string().max(
      PUBLISH_DESCRIPTION_MAX_LENGTH,
      `description must be at most ${PUBLISH_DESCRIPTION_MAX_LENGTH} characters.`,
    ),
    personaId: z.string({ error: () => 'personaId is required: publish under a persona.' }).regex(UUID_PATTERN, 'personaId must be a persona id.'),
    publishing: PublishingSchema,
    tags: z.array(z.string()).superRefine((tags, ctx) => {
      const error = publishTagsLimitError('tags', tags);
      if (error !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: error,
        });
      }
    }).optional(),
    privacyStatus: z.string().max(
      PUBLISH_PRIVACY_STATUS_MAX_LENGTH,
      `privacyStatus must be at most ${PUBLISH_PRIVACY_STATUS_MAX_LENGTH} characters.`,
    ).optional(),
    caption: z.string().max(
      PUBLISH_CAPTION_MAX_LENGTH,
      `caption must be at most ${PUBLISH_CAPTION_MAX_LENGTH} characters.`,
    ).optional(),
    firstComment: z.string().nullable().optional(),
    promptVersionId: z.string().regex(UUID_PATTERN, 'promptVersionId must be a UUID.').optional(),
    promptRef: PromptRefSchema.optional(),
    thumbnailUploadId: z.string().regex(UUID_PATTERN, 'thumbnailUploadId must be a UUID.').optional(),
    scriptId: z.string().regex(UUID_PATTERN, 'scriptId must be a UUID.').optional(),
    experimentAssignmentId: z.string().regex(UUID_PATTERN, 'experimentAssignmentId must be a UUID.').optional(),
    idempotencyKey: z.string().max(
      PUBLISH_IDEMPOTENCY_KEY_MAX_LENGTH,
      `idempotencyKey must be at most ${PUBLISH_IDEMPOTENCY_KEY_MAX_LENGTH} characters.`,
    ).optional(),
  })
  .strict();

type PublishExistingMediaInput = z.infer<typeof MediaSchema>;

export function mediaUploadIds(media: PublishExistingMediaInput): string[] {
  if (media.kind !== 'upload') return [];
  return media.uploadIds ?? [media.uploadId];
}

function scriptIdIssues(input: z.infer<typeof BodySchema>): ValidationIssue[] {
  if (input.scriptId === undefined) return [];
  if (input.media.kind !== 'upload') {
    return [invalid('scriptId needs a video: use media.kind upload.', 'scriptId')];
  }
  if (mediaUploadIds(input.media).length > 1) {
    return [invalid('scriptId needs a single video: a carousel of images cannot carry a script.', 'scriptId')];
  }
  return [];
}

function uploadIdsIssues(media: PublishExistingMediaInput): ValidationIssue[] {
  if (media.kind !== 'upload' || media.uploadIds === undefined) return [];
  const issues: ValidationIssue[] = [];
  const lowered = media.uploadIds.map((id) => id.toLowerCase());
  if (new Set(lowered).size !== lowered.length) {
    issues.push(invalid('uploadIds must not repeat an upload: each image can appear once in a carousel.', 'media.uploadIds'));
  }
  if (lowered[0] !== media.uploadId.toLowerCase()) {
    issues.push(invalid('uploadIds must start with uploadId: the first image is the post primary media.', 'media.uploadIds'));
  }
  return issues;
}

export interface PublishExistingRequest {
  media: PublishExistingMediaInput;
  title: string;
  description: string;
  personaId: string;
  publishing: {
    mode: 'asap' | 'scheduled';
    providers: Provider[];
    accounts: Record<string, string[] | undefined> | undefined;
    schedule: { publishAt: string; timezone: string; scheduleMode: ScheduleMode } | undefined;
    pinterestBoardId: string | null;
  };
  tags: string[] | undefined;
  privacyStatus: string | undefined;
  caption: string | undefined;
  firstComment: string | null;
  promptVersionId: string | undefined;
  promptRef?: string;
  thumbnailUploadId: string | undefined;
  scriptId?: string | undefined;
  experimentAssignmentId?: string;
  idempotencyKey: string | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => invalid(issue.message, issue.path.join('.') || undefined));
}

export const INLINE_IMAGE_RETIRED_MESSAGE =
  'media.kind image (base64 imageData) is no longer accepted. Upload the JPEG or PNG instead: POST /api/videos/upload-url, ' +
  "PUT the bytes to its signedUrl, POST /api/videos/uploads/{uploadId}/complete, then send media { kind: 'upload', uploadId }.";

export function inlineImageRetiredIssue(): ValidationIssue {
  return invalid(INLINE_IMAGE_RETIRED_MESSAGE, 'media.kind');
}

export function parsePublishExistingBody(body: unknown): Checked<z.infer<typeof BodySchema>> {
  if (!isRecord(body)) {
    return { ok: false, issues: [invalid('A JSON body is required.', undefined)] };
  }
  if (isRecord(body.media) && typeof body.media.kind === 'string') {
    const kind = body.media.kind;
    if (kind === 'image') return { ok: false, issues: [inlineImageRetiredIssue()] };
    if (kind !== 'upload' && kind !== 'text') {
      return {
        ok: false,
        issues: [invalid('media.kind must be upload or text.', 'media.kind')],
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

function experimentAssignmentIssues(
  input: z.infer<typeof BodySchema>,
  providers: readonly string[],
): ValidationIssue[] {
  if (input.experimentAssignmentId === undefined) return [];
  const issues: ValidationIssue[] = [];
  if (input.publishing.mode === 'asap') {
    issues.push(invalid('experimentAssignmentId only applies to scheduled posts: an immediate publish leaves no slot to measure.', 'experimentAssignmentId'));
  }
  if (!providers.includes('youtube')) {
    issues.push(invalid('experimentAssignmentId only applies to YouTube: add youtube to publishing.providers.', 'experimentAssignmentId'));
  }
  return issues;
}

function scheduleDeliveryIssues(input: z.infer<typeof BodySchema>): ValidationIssue[] {
  if (input.publishing.schedule?.scheduleMode !== 'native') return [];
  return [invalid(
    "publishing.schedule.scheduleMode 'native' is no longer accepted: scheduled posts always publish from this site at publishAt. Omit scheduleMode or send 'site'.",
    'publishing.schedule.scheduleMode',
  )];
}

function scheduleModeIssues(input: z.infer<typeof BodySchema>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const mode = input.publishing.mode;
  if (mode === 'asap' && input.publishing.schedule !== undefined) {
    issues.push(invalid("publishing.schedule must not be set when publishing.mode is 'asap'.", 'publishing.schedule'));
  }
  if (mode === 'scheduled' && input.publishing.schedule === undefined) {
    issues.push(invalid("publishing.schedule is required when publishing.mode is 'scheduled'.", 'publishing.schedule'));
  }
  if (mode === 'asap' && input.promptVersionId !== undefined) {
    issues.push(invalid('promptVersionId only applies to scheduled posts: an immediate publish leaves no slot to measure.', 'promptVersionId'));
  }
  if (mode === 'asap' && input.promptRef !== undefined) {
    issues.push(invalid('promptRef only applies to scheduled posts: an immediate publish leaves no slot to measure.', 'promptRef'));
  }
  if (input.promptVersionId !== undefined && input.promptRef !== undefined) {
    issues.push(invalid('Pass promptVersionId or promptRef, not both.', 'promptRef'));
  }
  return issues;
}

function resolvedSchedule(input: z.infer<typeof BodySchema>): PublishExistingRequest['publishing']['schedule'] {
  const schedule = input.publishing.schedule;
  if (schedule === undefined) return undefined;
  return { ...schedule, scheduleMode: schedule.scheduleMode ?? 'site' };
}

function normalizedProvidersForChecks(
  input: z.infer<typeof BodySchema>,
  providers: Checked<Provider[]>,
): readonly string[] {
  return providers.ok ? providers.value : input.publishing.providers;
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
  const normalizedProviders = normalizedProvidersForChecks(input, providers);
  const firstCommentIssue = firstCommentRequiredIssue(providers, firstComment);
  if (firstCommentIssue !== null) issues.push(firstCommentIssue);
  const board = validatePinterestBoard(normalizedProviders, input.publishing.pinterestBoardId);
  if (!board.ok) issues.push(...board.issues);

  const mode = input.publishing.mode;
  issues.push(...scheduleModeIssues(input));
  issues.push(...scheduleDeliveryIssues(input));
  issues.push(...uploadIdsIssues(input.media));

  if (input.media.kind === 'image' && providers.ok) {
    const issue = imageProvidersIssue(providers.value);
    if (issue !== null) issues.push(issue);
  }
  if (providers.ok) {
    const mediaIssue = mediaCapabilityIssue(input.media.kind, providers.value);
    if (mediaIssue !== null) issues.push(mediaIssue);
  }

  issues.push(...experimentAssignmentIssues(input, normalizedProviders));

  if (input.thumbnailUploadId !== undefined) {
    const issue = thumbnailIssue(input.media, input.thumbnailUploadId, normalizedProviders);
    if (issue !== null) issues.push(issue);
  }

  issues.push(...scriptIdIssues(input));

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
        schedule: resolvedSchedule(input),
        pinterestBoardId: board.value,
      },
      tags: input.tags,
      privacyStatus: input.privacyStatus,
      caption: input.caption,
      firstComment: firstComment.value,
      promptVersionId: input.promptVersionId,
      promptRef: input.promptRef,
      thumbnailUploadId: input.thumbnailUploadId,
      scriptId: input.scriptId,
      experimentAssignmentId: input.experimentAssignmentId,
      idempotencyKey: input.idempotencyKey,
    },
  };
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
  if (mediaUploadIds(media).length > 1) {
    return invalid('thumbnailUploadId is for a single video; a carousel of images takes no thumbnail.', 'thumbnailUploadId');
  }
  if (media.uploadId.toLowerCase() === thumbnailUploadId.toLowerCase()) {
    return invalid('thumbnailUploadId must be a different upload than the video.', 'thumbnailUploadId');
  }
  if (media.uploadIds?.some((id) => id.toLowerCase() === thumbnailUploadId.toLowerCase())) {
    return invalid('thumbnailUploadId must be a different upload than the carousel images.', 'thumbnailUploadId');
  }
  return null;
}

export function imageProvidersIssue(providers: readonly string[]): ValidationIssue | null {
  if (providers.length === 0) return null;
  const checked = validateProviders([...providers]);
  if (!checked.ok) {
    return checked.issues[0] ?? invalid('Invalid provider.', 'publishing.providers');
  }
  const videoOnly = checked.value.filter((provider) => !providerSupportsMedia(provider, 'image'));
  if (videoOnly.length === 0) return null;
  return invalid(
    `Images can be published to ${IMAGE_PROVIDERS.join(', ')} only; ${videoOnly.join(', ')} take${videoOnly.length === 1 ? 's' : ''} video.`,
    'publishing.providers',
  );
}

export function mediaCapabilityIssue(
  mediaKind: 'upload' | 'image' | 'text',
  providers: readonly Provider[],
): ValidationIssue | null {
  const textOnly = providers.filter((provider) => isTextOnlyProvider(provider));
  const mediaProviders = providers.filter((provider) => !isTextOnlyProvider(provider));
  if (mediaKind === 'text') {
    if (mediaProviders.length === 0) return null;
    return invalid(
      `Text-only posts are not accepted by ${mediaProviders.join(', ')}: use media.kind upload with a video or image.`,
      'publishing.providers',
    );
  }
  if (textOnly.length === 0) return null;
  if (textOnly.length < providers.length) {
    return invalid(
      `Cannot mix text-only providers (${textOnly.join(', ')}) with media providers (${mediaProviders.join(', ')}) in one post: select only text-only providers with media.kind text, or only media providers with media.kind upload.`,
      'publishing.providers',
    );
  }
  return invalid(
    `${textOnly.join(', ')} publish text only: use media.kind text (no media upload).`,
    'media.kind',
  );
}
