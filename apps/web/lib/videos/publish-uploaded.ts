import 'server-only';

import { ValidationError } from '@/lib/errors';
import { scrubErrorText } from '@/lib/publisher/scrub-error';
import { isSocialProvider, type SocialProvider } from '@/lib/providers/registry';
import { isCommentProvider, isTitleProvider } from '@/lib/contracts/providers';
import { checkFirstComment } from '@/lib/contracts/first-comment';
import {
  PUBLISH_BOARD_ID_MAX_LENGTH,
  PUBLISH_CAPTION_MAX_LENGTH,
  PUBLISH_DESCRIPTION_MAX_LENGTH,
  PUBLISH_PRIVACY_STATUS_MAX_LENGTH,
  PUBLISH_TITLE_MAX_LENGTH,
  publishAccountIdsLimitError,
  publishTagsLimitError,
} from '@/lib/contracts/publish-limits';
import { narrowFirstCommentWarnings } from '@/lib/first-comment/form-field';
import { PUBLISH_HANDLERS } from '@/lib/upload/publish-handlers';
import { parsePendingRemote } from '@/lib/upload/remote-work';
import type { ContentUploadAccountResult } from '@/lib/upload/content-upload-result';

export interface PublishUploadedInput {
  personaId: string;
  uploadId: string;
  provider: SocialProvider;
  accountIds: string[];
  title?: string;
  description?: string;
  tags?: string[];
  privacyStatus?: string;
  caption?: string;
  boardId?: string;
  firstComment?: string;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(body: Record<string, unknown>, field: string, maxLength: number): string | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new ValidationError(`${field} must be a string.`, field);
  }
  if (value.length > maxLength) {
    throw new ValidationError(`${field} must be at most ${maxLength} characters.`, field);
  }
  return value;
}


export function parsePublishBody(body: unknown): PublishUploadedInput {
  if (!isRecord(body)) {
    throw new ValidationError('A JSON body with uploadId, provider and accountIds is required.', 'uploadId');
  }
  const uploadId = body.uploadId;
  if (typeof uploadId !== 'string' || !UUID_PATTERN.test(uploadId)) {
    throw new ValidationError('uploadId must be the id returned by the signed-upload mint step.', 'uploadId');
  }
  if (!isSocialProvider(body.provider)) {
    throw new ValidationError('provider is invalid.', 'provider');
  }
  const provider = body.provider;
  const rawIds = body.accountIds;
  if (
    !Array.isArray(rawIds) ||
    rawIds.length === 0 ||
    rawIds.some((id) => typeof id !== 'string' || id.trim() === '')
  ) {
    throw new ValidationError('At least one account ID is required.', 'accountIds');
  }
  const accountIds = rawIds.map((id) => (id as string).trim());
  const accountError = publishAccountIdsLimitError('accountIds', accountIds);
  if (accountError !== null) throw new ValidationError(accountError, 'accountIds');
  const tags = body.tags;
  if (tags !== undefined && (!Array.isArray(tags) || tags.some((tag) => typeof tag !== 'string'))) {
    throw new ValidationError('tags must be a list of strings.', 'tags');
  }
  const tagList = tags as string[] | undefined;
  if (tagList !== undefined) {
    const tagError = publishTagsLimitError('tags', tagList);
    if (tagError !== null) throw new ValidationError(tagError, 'tags');
  }
  const personaId = body.personaId;
  if (typeof personaId !== 'string' || !UUID_PATTERN.test(personaId.trim())) {
    throw new ValidationError('personaId is required: publish under a persona.', 'personaId');
  }
  const firstComment = checkFirstComment(body.firstComment);
  if (!firstComment.ok) throw new ValidationError(firstComment.error, 'firstComment');
  if (isCommentProvider(provider) && firstComment.value === null) {
    throw new ValidationError('firstComment is required: the selected network posts a first comment.', 'firstComment');
  }
  const input: PublishUploadedInput = {
    personaId: personaId.trim(),
    uploadId,
    provider,
    accountIds,
    title: optionalString(body, 'title', PUBLISH_TITLE_MAX_LENGTH),
    description: optionalString(body, 'description', PUBLISH_DESCRIPTION_MAX_LENGTH),
    tags: tagList,
    privacyStatus: optionalString(body, 'privacyStatus', PUBLISH_PRIVACY_STATUS_MAX_LENGTH),
    caption: optionalString(body, 'caption', PUBLISH_CAPTION_MAX_LENGTH),
    boardId: optionalString(body, 'boardId', PUBLISH_BOARD_ID_MAX_LENGTH),
    ...(firstComment.value === null ? {} : { firstComment: firstComment.value }),
  };
  validatePublishFields(input);
  return input;
}

function validateYoutubeFields(input: PublishUploadedInput): void {
  if (input.tags === undefined || input.tags.length === 0) {
    throw new ValidationError('Video tags are required', 'tags');
  }
  if (
    input.privacyStatus === undefined ||
    !['public', 'private', 'unlisted'].includes(input.privacyStatus)
  ) {
    throw new ValidationError('Invalid privacy status. Use "public", "private" or "unlisted"', 'privacyStatus');
  }
}

function validateTitleFields(input: PublishUploadedInput): void {
  if (input.title === undefined || input.title.trim() === '') {
    throw new ValidationError('Video title is required', 'title');
  }
  if (input.description === undefined || input.description.trim() === '') {
    throw new ValidationError('Video description is required', 'description');
  }
  if (input.provider === 'youtube') validateYoutubeFields(input);
}

function validatePinterestFields(input: PublishUploadedInput): void {
  if (input.boardId !== undefined && input.boardId.trim() === '') {
    throw new ValidationError('boardId must not be blank: omit it to use the default board of the account.', 'boardId');
  }
  const description = (input.description ?? '').trim() !== '' ? input.description : input.caption;
  if (description === undefined || description.trim() === '') {
    throw new ValidationError('description or caption is required for pinterest.', 'description');
  }
}

function validatePublishFields(input: PublishUploadedInput): void {
  if (isTitleProvider(input.provider)) {
    validateTitleFields(input);
    return;
  }
  if (input.provider === 'pinterest') {
    validatePinterestFields(input);
    return;
  }
  if (input.caption === undefined || input.caption.trim() === '') {
    throw new ValidationError('Caption is required', 'caption');
  }
}

export interface PublishUploadedResult {
  success: boolean;
  provider: SocialProvider;
  results: ContentUploadAccountResult[];
  logId: string;
}

const PUBLISH_RESULT_STRING_FIELDS = [
  'videoId',
  'videoUrl',
  'postId',
  'mediaId',
  'permalink',
  'error',
  'errorCode',
] as const;

function attachResultStrings(item: Record<string, unknown>, result: ContentUploadAccountResult): void {
  for (const field of PUBLISH_RESULT_STRING_FIELDS) {
    const value = item[field];
    if (typeof value === 'string') result[field] = value;
  }
}

function normalizedResultOf(
  item: Record<string, unknown> & { accountId: string; success: boolean },
): ContentUploadAccountResult {
  const result: ContentUploadAccountResult = { accountId: item.accountId, success: item.success };
  attachResultStrings(item, result);
  if (typeof item.detail === 'string' && item.detail !== '') result.detail = scrubErrorText(item.detail, 500);
  if (typeof item.idempotencyKey === 'string') result.idempotencyKey = item.idempotencyKey;
  if (typeof item.retryAfterSeconds === 'number' && Number.isFinite(item.retryAfterSeconds) && item.retryAfterSeconds > 0) {
    result.retryAfterSeconds = item.retryAfterSeconds;
  }
  const warnings = narrowFirstCommentWarnings(item.warnings);
  if (warnings.length > 0) result.warnings = warnings;
  const pendingRemote = parsePendingRemote(item.pendingRemote);
  if (pendingRemote !== null) result.pendingRemote = pendingRemote;
  return result;
}

function normalizePublishResponse(
  provider: SocialProvider,
  response: unknown,
  logId: string,
): PublishUploadedResult {
  if (!isRecord(response) || !Array.isArray(response.results)) {
    throw new Error(`The ${provider} publish handler returned a malformed response.`);
  }
  const results: ContentUploadAccountResult[] = [];
  for (const item of response.results as unknown[]) {
    if (!isRecord(item) || typeof item.accountId !== 'string' || typeof item.success !== 'boolean') {
      throw new Error(`The ${provider} publish handler returned a malformed account result.`);
    }
    results.push(normalizedResultOf({ ...item, accountId: item.accountId, success: item.success }));
  }
  return {
    success: response.success === true,
    provider,
    results,
    logId: typeof response.logId === 'string' ? response.logId : logId,
  };
}

export async function dispatchPublish(
  provider: SocialProvider,
  formData: FormData,
  userId: string,
  logId: string,
  startTime: number,
): Promise<PublishUploadedResult> {
  const response: unknown = await PUBLISH_HANDLERS[provider](formData, userId, logId, startTime);
  return normalizePublishResponse(provider, response, logId);
}
