export const YOUTUBE_THUMBNAIL_MAX_BYTES = 2 * 1024 * 1024;
export const YOUTUBE_THUMBNAIL_MAX_MB = YOUTUBE_THUMBNAIL_MAX_BYTES / (1024 * 1024);
export const YOUTUBE_THUMBNAIL_CONTENT_TYPES = ['image/jpeg', 'image/png'] as const;
export type YoutubeThumbnailContentType = (typeof YOUTUBE_THUMBNAIL_CONTENT_TYPES)[number];

export const THUMBNAIL_FIELD = 'thumbnail';

export const THUMBNAIL_WARNING_CODES = ['THUMBNAIL_FAILED', 'THUMBNAIL_CHANNEL_UNVERIFIED'] as const;
export type ThumbnailWarningCode = (typeof THUMBNAIL_WARNING_CODES)[number];

export function isThumbnailWarningCode(value: unknown): value is ThumbnailWarningCode {
  return typeof value === 'string' && (THUMBNAIL_WARNING_CODES as readonly string[]).includes(value);
}

export function isYoutubeThumbnailContentType(value: unknown): value is YoutubeThumbnailContentType {
  return typeof value === 'string' && (YOUTUBE_THUMBNAIL_CONTENT_TYPES as readonly string[]).includes(value);
}

export const THUMBNAIL_REQUIREMENT_MESSAGE = `The thumbnail must be a JPEG or PNG image of at most ${YOUTUBE_THUMBNAIL_MAX_MB} MB.`;
