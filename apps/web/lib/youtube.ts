import 'server-only';

import { withCallSignal } from '@/lib/call-signal';
import type { OAuth2Client } from 'google-auth-library';
import { Readable } from 'stream';
import { logger } from '@/lib/logger';
import { AuthError } from '@/lib/errors';
import { stepUpload, uploadToCompletion } from '@/lib/upload/resumable/driver';
import type { ResumableStep, UploadDeadline } from '@/lib/upload/resumable/types';
import {
  createYouTubeResumableUpload,
  type YouTubeUploadResult,
  type YouTubeUploadState,
} from '@/lib/upload/resumable/youtube';

const YOUTUBE_THUMBNAIL_TIMEOUT_MS = 30_000;
const YOUTUBE_READ_TIMEOUT_MS = 15_000;

export interface YouTubeVideoMetadata {
  snippet: {
    title: string;
    description?: string;
    tags?: string[];
    categoryId?: string;
  };
  status: {
    privacyStatus: 'public' | 'private' | 'unlisted';
    publishAt?: string;
    selfDeclaredMadeForKids?: boolean;
    containsSyntheticMedia?: boolean;
  };
}

export interface YouTubeUploadOptions {
  title: string;
  description?: string;
  tags?: string[];
  privacyStatus?: 'public' | 'private' | 'unlisted';
  categoryId?: string;
  aiLabel?: boolean;
}

export async function getYouTubeClient(authClient: OAuth2Client) {
  const { youtube } = await import('googleapis/build/src/apis/youtube/index.js');
  return youtube({
    version: 'v3',
    auth: authClient
  } as never);
}

export async function createGoogleOAuth2Client(redirectUriOverride?: string): Promise<OAuth2Client> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = redirectUriOverride ?? process.env.GOOGLE_REDIRECT_URI;

  const logId = logger.generateLogId();

  logger.info('🔍 OAuth2Client creation - diagnostics', {
    logId,
    component: 'createGoogleOAuth2Client',
    clientId: clientId ? `${clientId.substring(0, 20)}...` : '❌ NOT SET',
    clientSecret: clientSecret ? '✅ SET' : '❌ NOT SET',
    redirectUri: redirectUri,
    timestamp: new Date().toISOString()
  });

  if (!clientId || !clientSecret) {
    logger.error('❌ Critical failure - OAuth credentials not configured', new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set in environment variables'), {
      logId,
      component: 'createGoogleOAuth2Client',
      missingCredentials: {
        clientId: !clientId,
        clientSecret: !clientSecret
      }
    });
    throw new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set in environment variables');
  }

  if (!redirectUri) {
    logger.error('❌ Critical failure - GOOGLE_REDIRECT_URI not configured', new Error('GOOGLE_REDIRECT_URI must be set in environment variables'), {
      logId,
      component: 'createGoogleOAuth2Client',
      missingRedirectUri: true
    });
    throw new Error('GOOGLE_REDIRECT_URI must be set in environment variables');
  }

  const { OAuth2Client } = await import('google-auth-library');
  const oauth2Client = new OAuth2Client(clientId, clientSecret, redirectUri);

  logger.info('✅ OAuth2Client created successfully', {
    logId,
    component: 'createGoogleOAuth2Client',
    redirectUri,
    clientIdPrefix: `${clientId.substring(0, 15)}...`,
    timestamp: new Date().toISOString()
  });

  return oauth2Client;
}

export async function refreshYoutubeTokenFromPayload(
  tokens: { access_token?: unknown; refresh_token?: unknown },
): Promise<{ accessToken: string; refreshToken?: string; expiresInSeconds: number }> {
  const refreshToken = typeof tokens.refresh_token === 'string' ? tokens.refresh_token : '';
  if (refreshToken === '') {
    throw new AuthError('YouTube refresh token is missing. Reconnect the channel.', 'dead_grant');
  }
  const oauth2Client = await createGoogleOAuth2Client();
  oauth2Client.setCredentials({ refresh_token: refreshToken });
  let credentials;
  try {
    credentials = (await oauth2Client.refreshAccessToken()).credentials;
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'response' in error
      ? (error as { response?: { data?: { error?: unknown } } }).response?.data?.error
      : undefined;
    if (code === 'invalid_grant') {
      throw new AuthError('YouTube refresh token was rejected. Reconnect the channel.', 'dead_grant');
    }
    throw error;
  }
  if (typeof credentials.access_token !== 'string' || credentials.access_token === '') {
    throw new AuthError('YouTube token refresh returned no access token.', 'dead_grant');
  }
  const expiresInSeconds = typeof credentials.expiry_date === 'number'
    ? Math.floor((credentials.expiry_date - Date.now()) / 1000)
    : 3600;
  return {
    accessToken: credentials.access_token,
    ...(typeof credentials.refresh_token === 'string' && credentials.refresh_token !== ''
      ? { refreshToken: credentials.refresh_token }
      : {}),
    expiresInSeconds,
  };
}

export const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'profile',
  'email',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
  'https://www.googleapis.com/auth/youtube.force-ssl',
  'https://www.googleapis.com/auth/yt-analytics.readonly',
] as const;

export function generateGoogleAuthUrl(oauth2Client: OAuth2Client, state?: string): string {
  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: [...GOOGLE_OAUTH_SCOPES],
    prompt: 'consent',
    ...(state ? { state } : {}),
  });

  const logId = logger.generateLogId();

  logger.info('🔗 Generated authorization URL - diagnostics', {
    logId,
    component: 'generateGoogleAuthUrl',
    authUrlGenerated: true,
    authUrlPreview: authUrl.substring(0, 100) + '...',
    scopes: [...GOOGLE_OAUTH_SCOPES],
    accessType: 'offline',
    prompt: 'consent',
    timestamp: new Date().toISOString()
  });

  return authUrl;
}

export function createVideoMetadata(options: YouTubeUploadOptions): YouTubeVideoMetadata {
  return {
    snippet: {
      title: options.title,
      ...(options.description !== undefined ? { description: options.description } : {}),
      ...(options.tags !== undefined ? { tags: options.tags } : {}),
      categoryId: options.categoryId || '22'
    },
    status: {
      privacyStatus: options.privacyStatus || 'public',
      selfDeclaredMadeForKids: false,
      containsSyntheticMedia: options.aiLabel === true
    }
  };
}

function videoBlob(videoFile: File | Buffer): Blob {
  return videoFile instanceof File
    ? videoFile
    : new Blob([
        new Uint8Array(videoFile.buffer, videoFile.byteOffset, videoFile.byteLength) as Uint8Array<ArrayBuffer>,
    ]);
}

function youtubeUpload(authClient: OAuth2Client, metadata: YouTubeVideoMetadata, contentType: string) {
  return createYouTubeResumableUpload({
    metadata,
    contentType,
    accessToken: async () => {
      const { token } = await authClient.getAccessToken();
      if (typeof token !== 'string' || token === '') throw new AuthError('No access token for the YouTube upload', 'invalid_token');
      return token;
    },
  });
}

function contentTypeOf(videoFile: File | Buffer): string {
  return videoFile instanceof File && videoFile.type.startsWith('video/') ? videoFile.type : 'video/mp4';
}

export async function uploadYouTubeVideo(
  authClient: OAuth2Client,
  videoFile: File | Buffer,
  metadata: YouTubeVideoMetadata,
): Promise<{ id: string; url: string }> {
  const upload = youtubeUpload(authClient, metadata, contentTypeOf(videoFile));
  return uploadToCompletion(upload, videoBlob(videoFile));
}

export async function uploadYouTubeVideoStep(
  authClient: OAuth2Client,
  videoFile: File | Buffer,
  metadata: YouTubeVideoMetadata,
  hop: { state: YouTubeUploadState | undefined; deadline: UploadDeadline | undefined },
): Promise<ResumableStep<YouTubeUploadState, YouTubeUploadResult>> {
  const upload = youtubeUpload(authClient, metadata, contentTypeOf(videoFile));
  return stepUpload(upload, hop.state, videoBlob(videoFile), hop.deadline);
}

export async function setYouTubeThumbnail(
  authClient: OAuth2Client,
  videoId: string,
  thumbnail: { buffer: Buffer; contentType: string },
  callSignal?: AbortSignal,
): Promise<void> {
  const youtube = await getYouTubeClient(authClient);
  await youtube.thumbnails.set(
    {
      videoId,
      media: { mimeType: thumbnail.contentType, body: Readable.from(thumbnail.buffer) },
    },
    { timeout: YOUTUBE_THUMBNAIL_TIMEOUT_MS, signal: withCallSignal(callSignal, YOUTUBE_THUMBNAIL_TIMEOUT_MS) },
  );
}

export const YOUTUBE_STATISTICS_MAX_IDS = 50;

export async function getYouTubeVideoStatistics(
  authClient: OAuth2Client,
  videoIds: readonly string[],
): Promise<unknown[]> {
  const youtube = await getYouTubeClient(authClient);
  const response = await youtube.videos.list(
    { part: ['statistics'], id: [...videoIds], maxResults: YOUTUBE_STATISTICS_MAX_IDS },
    { timeout: YOUTUBE_READ_TIMEOUT_MS },
  );
  if (!Array.isArray(response.data.items)) throw new Error('YouTube video statistics answered no items');
  return response.data.items;
}

export async function getYouTubeVideoInfo(
  authClient: OAuth2Client,
  videoId: string
): Promise<unknown> {
  const youtube = await getYouTubeClient(authClient);

  const response = await youtube.videos.list(
    {
      part: ['snippet', 'status', 'statistics', 'contentDetails'],
      id: [videoId]
    },
    { timeout: YOUTUBE_READ_TIMEOUT_MS },
  );

  if (!response.data.items || response.data.items.length === 0) {
    throw new Error('Video not found');
  }

  return response.data.items[0];
}
