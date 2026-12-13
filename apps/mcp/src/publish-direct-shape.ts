import { z } from 'zod';
import { MAX_UPLOAD_VIDEO_MB } from './limits.js';
import { FIRST_COMMENT_MAX_LENGTH } from './contracts/first-comment.js';
import { COMMENT_PROVIDERS, SOCIAL_PROVIDERS } from './contracts/providers.js';
import { PERSONA_REF } from './refs.js';

const FIRST_COMMENT_DESCRIPTION = `Required on comment networks: a comment the publisher posts on the new post right after it goes live, up to ${FIRST_COMMENT_MAX_LENGTH} characters. Posted on ${COMMENT_PROVIDERS.join(', ')}; the other networks skip it. A failed comment never fails the post: the account result carries a warnings code (FIRST_COMMENT_FAILED, FIRST_COMMENT_RECONNECT_REQUIRED when the account was connected before the comment permission existed and must be reconnected, FIRST_COMMENT_UNSUPPORTED_CHAT for a Telegram channel, where a bot cannot comment; groups get a reply, FIRST_COMMENT_TOO_LONG over the network limit). It cannot be pinned.`;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What the publish handlers validate once the caller's names are resolved: ids only. */
export const PublishPersonaIdSchema = z
  .string()
  .trim()
  .regex(UUID_PATTERN, 'personaId is required: publish under a persona.');
export const PublishAccountIdsSchema = z
  .array(z.string().min(1))
  .refine((ids) => ids.length > 0, 'At least one account ID is required');

const ACCOUNTS = z
  .array(z.string().min(1))
  .min(1, 'Provide at least one account')
  .describe('Target accounts, each a name or id from accounts (action: list). from_file and publish_upload publish on provider only, so every account here must be on it. publish_existing reaches every network of the accounts, so one call there can span networks.');

/** What the caller sends: the persona and its accounts by name or id, like every other tool. */
export const PublishVideoDirectShape = {
  persona: PERSONA_REF.describe('The persona this post goes out under, by name or id (personas (action: list) shows both). Target accounts must be bound to this persona.'),
  provider: z
    .enum(SOCIAL_PROVIDERS)
    .describe('The social platform to publish the video to.'),
  videoPath: z
    .string()
    .min(1, 'videoPath is required')
    .describe(
      `Local path to the video file (.mp4 or .mov, max ${MAX_UPLOAD_VIDEO_MB} MB). It is uploaded straight to storage and queued to publish now as-is: no generation.`,
    ),
  accounts: ACCOUNTS,
  title: z
    .string()
    .optional()
    .describe('YouTube/Rumble/Fanvue: required video title. Pinterest: pin title (optional).'),
  description: z
    .string()
    .optional()
    .describe('YouTube/Rumble/Fanvue: required video description. Pinterest: pin description (optional; caption is used when omitted).'),
  tags: z
    .array(z.string())
    .optional()
    .describe('YouTube only: required list of tags.'),
  privacyStatus: z
    .enum(['public', 'private', 'unlisted'])
    .optional()
    .describe('YouTube only: required privacy status.'),
  caption: z
    .string()
    .optional()
    .describe('Instagram/Bluesky/LinkedIn/Threads/Facebook/3Speak: required caption. Pinterest: used as the pin description when description is omitted.'),
  boardId: z
    .string()
    .optional()
    .describe('Pinterest only: the board to publish the pin to (the id from accounts (action: list_boards)). Required for pinterest.'),
  firstComment: z
    .string()
    .trim()
    .max(FIRST_COMMENT_MAX_LENGTH, `firstComment must be at most ${FIRST_COMMENT_MAX_LENGTH} characters`)
    .optional()
    .describe(FIRST_COMMENT_DESCRIPTION),
};

const PublishVideoDirectFields = {
  personaId: PublishPersonaIdSchema,
  provider: PublishVideoDirectShape.provider,
  videoPath: PublishVideoDirectShape.videoPath,
  accountIds: PublishAccountIdsSchema,
  title: PublishVideoDirectShape.title,
  description: PublishVideoDirectShape.description,
  tags: PublishVideoDirectShape.tags,
  privacyStatus: PublishVideoDirectShape.privacyStatus,
  caption: PublishVideoDirectShape.caption,
  boardId: PublishVideoDirectShape.boardId,
  firstComment: PublishVideoDirectShape.firstComment,
};

export function requireFirstCommentForProvider(
  value: { provider: string; firstComment?: string },
  ctx: z.RefinementCtx,
): void {
  if (
    (COMMENT_PROVIDERS as readonly string[]).includes(value.provider) &&
    (value.firstComment === undefined || value.firstComment.trim() === '')
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['firstComment'],
      message: 'firstComment is required: the selected network posts a first comment.',
    });
  }
}

export const PublishVideoDirectSchema = z.object(PublishVideoDirectFields).strict().superRefine(requireFirstCommentForProvider);
