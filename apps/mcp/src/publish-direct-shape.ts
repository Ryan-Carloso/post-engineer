import { z } from 'zod';
import { MAX_UPLOAD_VIDEO_MB } from './limits.js';
import { FIRST_COMMENT_MAX_LENGTH } from './contracts/first-comment.js';
import { FIRST_COMMENT_PROVIDERS, SOCIAL_PROVIDERS, isTextOnlyProvider, isTitleProvider, postsFirstComment } from './contracts/providers.js';
import { PERSONA_REF } from './refs.js';

const FIRST_COMMENT_DESCRIPTION = `Required on comment networks: a comment posted on the new post right after it goes live, up to ${FIRST_COMMENT_MAX_LENGTH} characters. Posted on ${FIRST_COMMENT_PROVIDERS.join(', ')}; the other networks skip it. A failed comment never fails the post: the result carries a warnings code (FIRST_COMMENT_FAILED, FIRST_COMMENT_RECONNECT_REQUIRED when the account was connected before the comment permission existed and must be reconnected, FIRST_COMMENT_UNSUPPORTED_CHAT for a Telegram channel, where a bot cannot comment; groups get a reply, FIRST_COMMENT_TOO_LONG over the network limit). It cannot be pinned.`;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  .describe('Target accounts, each a name or id from accounts (action: list). from_file and publish_upload publish on provider only, so every account must be on it; publish_existing reaches every account network, so one call can span networks.');

export const PublishVideoDirectShape = {
  persona: PERSONA_REF.describe('The persona this post goes out under, by name or id. Target accounts must be bound to this persona.'),
  provider: z
    .enum(SOCIAL_PROVIDERS)
    .describe('The social platform to publish to (Ghost: images only; Blogger: text only).'),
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
    .describe('YouTube/Fanvue/WordPress/Blogger/Ghost: required title. Pinterest: optional pin title.'),
  description: z
    .string()
    .optional()
    .describe('YouTube/Fanvue/WordPress/Blogger/Ghost: required description (Ghost: HTML paragraphs; Blogger: HTML body; WordPress escapes HTML). Pinterest: optional pin description (caption if omitted).'),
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
    .describe('Instagram/Bluesky/LinkedIn/Threads/Facebook/3Speak/Tumblr/Mastodon: required caption. Pinterest: used as the pin description when description is omitted.'),
  boardId: z
    .string()
    .optional()
    .describe('Pinterest only: the board id from accounts (action: list_boards). Omit it to use the default board of the account.'),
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
  if (postsFirstComment(value.provider) && (value.firstComment === undefined || value.firstComment.trim() === '')) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['firstComment'],
      message: 'firstComment is required: the selected network posts a first comment.',
    });
  }
}

export function requireProviderPublishFields(
  value: {
    provider: string;
    title?: string;
    description?: string;
    tags?: string[];
    privacyStatus?: string;
    boardId?: string;
  },
  ctx: z.RefinementCtx,
): void {
  const blank = (field: string, text: string | undefined): void => {
    if (text === undefined || text.trim().length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: `${field} is required for ${value.provider}.` });
    }
  };
  if (isTextOnlyProvider(value.provider)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['provider'],
      message: `${value.provider} publishes text only: use publish_video (action: publish_existing) with mediaKind text, title and description.`,
    });
  }
  if (isTitleProvider(value.provider)) {
    blank('title', value.title);
    blank('description', value.description);
  }
  if (value.provider === 'youtube') {
    if (value.tags === undefined || value.tags.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['tags'], message: 'tags is required for youtube.' });
    }
    if (value.privacyStatus === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['privacyStatus'],
        message: 'privacyStatus is required for youtube.',
      });
    }
  }
  if (value.provider === 'pinterest' && value.boardId !== undefined) blank('boardId', value.boardId);
}

export const PublishVideoDirectSchema = z
  .object(PublishVideoDirectFields)
  .strict()
  .superRefine(requireFirstCommentForProvider)
  .superRefine(requireProviderPublishFields);
