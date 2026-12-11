import 'server-only';

import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { createGoogleOAuth2Client, createVideoMetadata, setYouTubeThumbnail, type YouTubeUploadOptions } from '@/lib/youtube';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import { logger } from '@/lib/logger';
import { AccountNotFoundError, ValidationError, UploadError, AuthError, InstagramApiError } from '@/lib/errors';
import {
  getSocialAccountTokens,
  touchSocialAccount,
  updateSocialAccountTokens,
  type SocialTokenPayload,
} from '@/lib/social-accounts';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { MAX_VIDEO_UPLOAD_BYTES, VIDEO_TOO_LARGE_MESSAGE } from '@/lib/contracts/upload-types';
import { MAX_FILE_SIZE, parseMediaUpload } from '@/lib/media/upload-schema';
import { publishInstagramAccount } from '@/lib/upload/instagram-remote';
import { remoteAccountResult, type PublishCall } from '@/lib/upload/remote-work';
import { runAfterResponse } from '@/lib/after-response';
import { cleanupPublishMedia, presignPublishMedia, uploadPublishMedia } from '@/lib/upload/publish-media';
import { resolveStoredPublishMedia } from '@/lib/upload/publish-media-file';
import { httpStatusOf, rememberDeadCredential, reportAccountUnauthorized } from './account-unauthorized';
import { TokenDecryptError } from '@/lib/token-crypto';
import { classifyUploadAccountError } from '@/lib/upload/account-error';
import { uploadErrorStatus } from '@/lib/upload/upload-error-status';
import { attemptFirstComment, readFirstCommentField } from '@/lib/first-comment/attempt';
import { postInstagramFirstComment } from '@/lib/first-comment/instagram';
import { postYouTubeFirstComment } from '@/lib/first-comment/youtube';
import { attemptThumbnail, readThumbnailField } from '@/lib/upload/youtube-thumbnail';
import type { OAuth2Client } from 'google-auth-library';
import type { ContentUploadAccountResult, ContentUploadResponse } from './content-upload-result';
import { getFreshSocialAccountTokens } from '@/lib/upload/fresh-token';
import { pendingAfterFailure, type PendingUpload, type UploadHop } from '@/lib/upload/resumable/hop';
import { youtubeAccountUpload } from '@/lib/upload/resumable/account-steps';

function isRevokedGoogleGrant(error: unknown): boolean {
  const status = httpStatusOf(error);
  if (status === 401) return true;
  if (status !== 400) return false;
  const response = typeof error === 'object' && error !== null && 'response' in error ? error.response : undefined;
  const data = typeof response === 'object' && response !== null && 'data' in response ? response.data : undefined;
  const code = typeof data === 'object' && data !== null && 'error' in data ? data.error : undefined;
  return code === 'invalid_grant';
}

export async function getAuthenticatedClient(
  ownerUserId: string,
  accountId: string,
): Promise<OAuth2Client> {
  const supabase = createSupabaseServiceClient();

  let tokens: SocialTokenPayload;
  try {
    const result = await getSocialAccountTokens(supabase, ownerUserId, 'youtube', accountId);
    tokens = result.tokens;
  } catch (error) {
    if (error instanceof TokenDecryptError) rememberDeadCredential('youtube', accountId, ownerUserId);
    else if (!(error instanceof AccountNotFoundError)) throw error;
    throw new AuthError(
      `Account ${accountId} not found for the API key owner. Start the OAuth flow first`,
      'account_not_found',
    );
  }

  try {
    const oauth2Client = await createGoogleOAuth2Client();
    oauth2Client.setCredentials(tokens);

    if (tokens.expiry_date && tokens.expiry_date <= Date.now()) {
      const refreshed = await oauth2Client.refreshAccessToken();
      const newCredentials = refreshed.credentials;
      oauth2Client.setCredentials(newCredentials);
      await updateSocialAccountTokens(supabase, ownerUserId, 'youtube', accountId, {
        access_token: newCredentials.access_token ?? tokens.access_token,
        refresh_token: newCredentials.refresh_token ?? tokens.refresh_token,
        token_type: newCredentials.token_type ?? undefined,
        expiry_date: newCredentials.expiry_date ?? undefined,
      });
    }

    await touchSocialAccount(supabase, ownerUserId, 'youtube', accountId);

    return oauth2Client;
  } catch (error) {
    if (error instanceof AuthError) throw error;
    if (isRevokedGoogleGrant(error)) rememberDeadCredential('youtube', accountId, ownerUserId);
    throw new AuthError('Failed to load account token. Start the OAuth flow again', 'invalid_token');
  }
}

interface YoutubeForm {
  video: File;
  accountIds: string[];
  firstCommentText: string | null;
  thumbnail: Awaited<ReturnType<typeof readThumbnailField>>;
  metadata: YouTubeUploadOptions;
}

function requireText(value: FormDataEntryValue | null, message: string, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new ValidationError(message, field);
  return value;
}

function readYoutubeVideo(formData: FormData): File {
  const video = formData.get('video');
  if (!(video instanceof File)) throw new ValidationError('No video file was sent', 'video');
  if (video.size > MAX_VIDEO_UPLOAD_BYTES) throw new ValidationError(VIDEO_TOO_LARGE_MESSAGE, 'video');
  if (!video.type.startsWith('video/')) throw new ValidationError('Invalid file. Must be a video', 'video');
  return video;
}

function readYoutubeTags(formData: FormData): string[] {
  const tags = requireText(formData.get('tags'), 'Video tags are required', 'tags');
  const parsed = tags.split(',').map((tag) => tag.trim()).filter((tag) => tag.length > 0);
  if (parsed.length === 0) throw new ValidationError('At least one tag is required', 'tags');
  return parsed;
}

function readYoutubePrivacy(formData: FormData): 'public' | 'private' | 'unlisted' {
  const privacyStatus = formData.get('privacyStatus');
  if (privacyStatus !== 'public' && privacyStatus !== 'private' && privacyStatus !== 'unlisted') {
    throw new ValidationError('Invalid privacy status. Use "public", "private" or "unlisted"', 'privacyStatus');
  }
  return privacyStatus;
}

async function readYoutubeForm(formData: FormData): Promise<YoutubeForm> {
  const accountIds = getAccountIdsFromFormData(formData, 'accountIds');
  if (accountIds.length === 0) throw new ValidationError('At least one account ID is required', 'accountIds');
  const video = readYoutubeVideo(formData);
  const title = requireText(formData.get('title'), 'Video title is required', 'title');
  const description = requireText(formData.get('description'), 'Video description is required', 'description');
  const tags = readYoutubeTags(formData);
  const privacyStatus = readYoutubePrivacy(formData);
  const aiLabelRaw = formData.get('aiLabel');
  if (aiLabelRaw !== null && aiLabelRaw !== 'true' && aiLabelRaw !== 'false') {
    throw new ValidationError('Invalid aiLabel. Use "true" or "false"', 'aiLabel');
  }
  const firstComment = readFirstCommentField(formData);
  if (!firstComment.ok) throw new ValidationError(firstComment.error, 'firstComment');
  const thumbnail = await readThumbnailField(formData);
  const metadata = { title: title.trim(), description: description.trim(), tags, privacyStatus, aiLabel: aiLabelRaw === 'true' };
  return { video, accountIds, firstCommentText: firstComment.text, thumbnail, metadata };
}

export async function handleYoutubeUpload(
  formData: FormData,
  ownerUserId: string,
  logId: string,
  startTime: number,
  hop?: UploadHop,
): Promise<ContentUploadResponse & { pending?: PendingUpload[] }> {
  const { video, accountIds, firstCommentText, thumbnail, metadata } = await readYoutubeForm(formData);
  const videoMetadata = createVideoMetadata(metadata);
  const results: ContentUploadAccountResult[] = [];
  const pending: PendingUpload[] = [];

  for (const accountId of accountIds) {
    const accountStart = Date.now();
    try {
      const oauth2Client = await getAuthenticatedClient(ownerUserId, accountId);
      const step = await youtubeAccountUpload(oauth2Client, video, videoMetadata, accountId, hop);
      if (!step.done) {
        pending.push({ accountId, state: step.state, reason: 'deadline' });
        continue;
      }
      const uploadResult = step.result;
      const durationStr = `${((Date.now() - accountStart) / 1000).toFixed(2)}s`;
      logger.logUploadSuccess(logId, {
        videoId: uploadResult.id,
        videoUrl: uploadResult.url,
        duration: Date.now() - accountStart,
      });

      const thumbnailOutcome = await attemptThumbnail({ accountId, videoId: uploadResult.id, thumbnail }, (bytes) =>
        setYouTubeThumbnail(oauth2Client, uploadResult.id, bytes),
      );
      const commentOutcome = await attemptFirstComment({ provider: 'youtube', accountId, text: firstCommentText }, async (text) => {
        const { token } = await oauth2Client.getAccessToken();
        if (typeof token !== 'string' || token === '') throw new AuthError('No access token for the comment', 'invalid_token');
        await postYouTubeFirstComment({ accessToken: token, videoId: uploadResult.id, text });
        return 'posted';
      });
      const warnings = [...(commentOutcome.warnings ?? []), ...(thumbnailOutcome.warnings ?? [])];
      results.push({
        accountId,
        success: true,
        videoId: uploadResult.id,
        videoUrl: uploadResult.url,
        uploadDuration: durationStr,
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown upload error';
      logger.warn('upload-content/youtube: one account failed (continuing with the rest)', {
        logId,
        metadata: { accountId, error: message },
      });
      reportAccountUnauthorized('youtube', accountId, ownerUserId, error);
      results.push({ accountId, success: false, ...classifyUploadAccountError(error) });
      const resumable = hop === undefined ? null : pendingAfterFailure(accountId, error);
      if (resumable !== null) pending.push(resumable);
    }
  }

  logger.info('Content upload (youtube) finished', {
    logId,
    metadata: {
      provider: 'youtube',
      totalAccounts: accountIds.length,
      successCount: results.filter((r) => r.success).length,
      duration: Date.now() - startTime,
    },
  });

  return { success: true, provider: 'youtube', results, logId, ...(hop === undefined ? {} : { pending }) };
}

function getExtension(mimeType: string): string {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
  };
  return map[mimeType] || 'bin';
}

interface InstagramPublishMedia {
  publicUrl: string;
  detectedType: string;
  storagePath: string;
  fileSize: number;
  usedArchive: boolean;
}

async function resolveStoredInstagramMedia(
  formData: FormData,
  ownerUserId: string,
  rawFile: FormDataEntryValue | null,
  storagePathRaw: FormDataEntryValue | null,
): Promise<InstagramPublishMedia | null> {
  const storedFields = {
    path: formData.get('storedMediaPath'),
    bucket: formData.get('storedMediaBucket'),
    kind: formData.get('storedMediaKind'),
  };
  const hasStored = storedFields.path !== null || storedFields.bucket !== null || storedFields.kind !== null;
  if (hasStored && rawFile instanceof File) {
    throw new ValidationError('Send either a file or storedMediaPath, not both', 'storedMediaPath');
  }
  if (hasStored && storagePathRaw !== null) {
    throw new ValidationError('Send either videoStoragePath or storedMediaPath, not both', 'storedMediaPath');
  }
  const stored = await resolveStoredPublishMedia(storedFields, ownerUserId);
  if (stored === null) return null;
  if (!stored.ok) {
    throw new ValidationError(stored.error, 'storedMediaPath');
  }
  const storedPathField = formData.get('storedMediaPath');
  if (typeof storedPathField !== 'string') {
    throw new ValidationError('storedMediaPath must be a string', 'storedMediaPath');
  }
  return {
    publicUrl: stored.url,
    detectedType: stored.kind === 'video' ? 'video/mp4' : 'image/jpeg',
    storagePath: storedPathField.trim(),
    fileSize: 0,
    usedArchive: true,
  };
}

async function resolveArchivedInstagramMedia(
  storagePathRaw: FormDataEntryValue | null,
  ownerUserId: string,
  rawFile: FormDataEntryValue | null,
): Promise<InstagramPublishMedia | null> {
  if (storagePathRaw === null) return null;
  if (typeof storagePathRaw !== 'string' || storagePathRaw.trim() === '') {
    throw new ValidationError('videoStoragePath must be a string', 'videoStoragePath');
  }
  if (rawFile instanceof File) {
    throw new ValidationError('Send either a file or videoStoragePath, not both', 'videoStoragePath');
  }
  const objectKey = storagePathRaw.trim();
  if (!objectKey.startsWith(`${ownerUserId}/`)) {
    throw new ValidationError('videoStoragePath must belong to this user', 'videoStoragePath');
  }
  return {
    publicUrl: await presignPublishMedia(objectKey),
    detectedType: 'video/mp4',
    storagePath: objectKey,
    fileSize: 0,
    usedArchive: true,
  };
}

async function resolveInstagramPublishMedia(
  formData: FormData,
  ownerUserId: string,
  rawFile: FormDataEntryValue | null,
  logId: string,
): Promise<InstagramPublishMedia> {
  const storagePathRaw = formData.get('videoStoragePath');
  const stored = await resolveStoredInstagramMedia(formData, ownerUserId, rawFile, storagePathRaw);
  if (stored !== null) return stored;
  const archived = await resolveArchivedInstagramMedia(storagePathRaw, ownerUserId, rawFile);
  if (archived !== null) return archived;
  let file: File | null = null;
  let buffer: Buffer = Buffer.alloc(0);
  if (rawFile instanceof File) {
    file = rawFile;
    if (file.size <= MAX_FILE_SIZE) {
      buffer = Buffer.from(await file.arrayBuffer());
    }
  }
  const parsed = parseMediaUpload(file, buffer);
  if (!parsed.success) {
    logger.warn('Media upload rejected during validation', {
      logId,
      endpoint: '/api/upload-content',
      metadata: { issues: parsed.issues },
    });
    throw new ValidationError(parsed.issues[0]?.code ?? 'FILE_REQUIRED', 'file');
  }
  const timestamp = Date.now();
  const random = crypto.randomBytes(4).toString('hex');
  const extension = getExtension(parsed.detectedType);
  const storagePath = `instagram/${timestamp}_${random}.${extension}`;
  return {
    publicUrl: await uploadPublishMedia(parsed.buffer, storagePath, parsed.detectedType),
    detectedType: parsed.detectedType,
    storagePath,
    fileSize: parsed.buffer.length,
    usedArchive: false,
  };
}

async function liveInstagramToken(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  ownerUserId: string,
  igUserId: string,
): Promise<string> {
  const { tokens } = await getFreshSocialAccountTokens(supabase, ownerUserId, 'instagram', igUserId);
  if (typeof tokens.access_token !== 'string' || tokens.access_token === '') {
    throw new InstagramApiError('Instagram token not found', 401);
  }
  if (typeof tokens.expiry_date === 'number' && Date.now() >= tokens.expiry_date) {
    throw new InstagramApiError('Instagram token expired. Please reconnect the account.', 401);
  }
  return tokens.access_token;
}

export async function handleInstagramUpload(
  formData: FormData,
  ownerUserId: string,
  logId: string,
  startTime: number,
  call?: PublishCall,
): Promise<ContentUploadResponse> {
  const accountIds = getAccountIdsFromFormData(formData, 'igAccountIds');
  const aiLabelRaw = formData.get('aiLabel');
  if (aiLabelRaw !== null && aiLabelRaw !== 'true' && aiLabelRaw !== 'false') {
    throw new ValidationError('Invalid aiLabel. Use "true" or "false"', 'aiLabel');
  }
  const captionRaw = formData.get('caption');
  const rawFile = formData.get('file');

  if (accountIds.length === 0) {
    throw new ValidationError('At least one Instagram account ID is required', 'igAccountIds');
  }
  if (typeof captionRaw !== 'string' || captionRaw.trim() === '') {
    throw new ValidationError('Caption is required', 'caption');
  }
  const firstComment = readFirstCommentField(formData);
  if (!firstComment.ok) throw new ValidationError(firstComment.error, 'firstComment');

  const { publicUrl, detectedType, storagePath, fileSize, usedArchive } = await resolveInstagramPublishMedia(
    formData,
    ownerUserId,
    rawFile,
    logId,
  );
  const isVideo = detectedType === 'video/mp4' || detectedType === 'video/quicktime';

  logger.info('upload-content/instagram: media stored, starting publishes', {
    logId,
    metadata: { accountCount: accountIds.length, detectedType, isVideo, fileSize, storagePath },
  });

  const supabase = createSupabaseServiceClient();
  const results: ContentUploadAccountResult[] = [];

  for (const igUserId of accountIds) {
    try {
      const accessToken = await liveInstagramToken(supabase, ownerUserId, igUserId);

      const published = await publishInstagramAccount(call, { igUserId, accessToken, caption: captionRaw.trim(), mediaUrl: publicUrl, isVideo, aiLabel: aiLabelRaw === 'true' });
      await touchSocialAccount(supabase, ownerUserId, 'instagram', igUserId);
      if (published === null) {
        results.push({ accountId: igUserId, success: true });
        continue;
      }

      results.push({
        accountId: igUserId,
        success: true,
        postId: published.postId,
        mediaId: published.mediaId,
        permalink: published.permalink,
        ...(await attemptFirstComment({ provider: 'instagram', accountId: igUserId, text: firstComment.text }, async (text) => {
          await postInstagramFirstComment({ accessToken, mediaId: published.postId, text });
          return 'posted';
        })),
      });
    } catch (error) {
      const remote = remoteAccountResult(igUserId, error);
      if (remote !== null) {
        results.push(remote);
        continue;
      }
      const message = error instanceof Error ? error.message : 'Unknown publishing error';
      logger.warn('upload-content/instagram: one account failed (continuing with the rest)', {
        logId,
        metadata: { igUserId, error: message, status: httpStatusOf(error) },
      });
      reportAccountUnauthorized('instagram', igUserId, ownerUserId, error);
      results.push({ accountId: igUserId, success: false, ...classifyUploadAccountError(error) });
    }
  }

  if (!usedArchive) {
    await runAfterResponse('instagram publish media cleanup', () => cleanupPublishMedia('instagram'));
  }

  logger.info('Content upload (instagram) finished', {
    logId,
    metadata: {
      provider: 'instagram',
      totalAccounts: accountIds.length,
      successCount: results.filter((r) => r.success).length,
      duration: Date.now() - startTime,
    },
  });

  return { success: true, provider: 'instagram', results, logId };
}

export function buildUploadErrorResponse(
  error: unknown,
  logId: string,
  startTime: number,
): NextResponse {
  const duration = Date.now() - startTime;
  const errorMessage = error instanceof Error ? error.message : 'Unknown upload error';

  logger.logUploadError(logId, new Error(errorMessage), {
    duration,
    endpoint: '/api/upload-content',
    method: 'POST',
    metadata: {
      errorType: error instanceof Error ? error.name : 'UNKNOWN_ERROR',
    },
  });

  const suggestions: string[] = [];
  if (error instanceof ValidationError) {
    suggestions.push('Check the submitted data');
    if ('field' in error && typeof error.field === 'string') {
      suggestions.push(`Field "${error.field}" is invalid`);
    }
  } else if (error instanceof InstagramApiError) {
    suggestions.push('Check the media format and URL accessibility');
    if (error.statusCode === 401) {
      suggestions.push('Reconnect the Instagram account');
    }
  } else if (error instanceof UploadError) {
    suggestions.push('Try again on a faster connection', 'The file may be corrupted');
  } else if (error instanceof AuthError) {
    suggestions.push('Start the OAuth flow again via /api/google-oauth/start', 'Check your credentials');
  } else {
    suggestions.push('Try again', 'Contact support if the problem persists');
  }

  const isValidationError = error instanceof ValidationError;
  const isInstagramError = error instanceof InstagramApiError;
  const isAuthError = error instanceof AuthError;
  const clientMessage = error instanceof Error && (isValidationError || isInstagramError || isAuthError)
    ? errorMessage
    : 'Upload processing failed. Please try again.';

  return NextResponse.json(
    {
      success: false,
      error: clientMessage,
      errorType: error instanceof Error ? error.name : 'UNKNOWN_ERROR',
      logId,
      metadata: { duration },
      suggestions,
    },
    { status: uploadErrorStatus(error) },
  );
}
