import 'server-only';

import {
  THUMBNAIL_FIELD,
  THUMBNAIL_REQUIREMENT_MESSAGE,
  YOUTUBE_THUMBNAIL_MAX_BYTES,
  isYoutubeThumbnailContentType,
  type ThumbnailWarningCode,
  type YoutubeThumbnailContentType,
} from '@/lib/contracts/thumbnail';
import { httpStatusOf } from '@/lib/account-break';
import { ValidationError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { detectMagicMimeType } from '@/lib/media/magic-bytes';
import { redactCredentialFragments } from '@/lib/scrub';

export interface YoutubeThumbnail {
  buffer: Buffer;
  contentType: YoutubeThumbnailContentType;
}

export type ThumbnailRun = (thumbnail: YoutubeThumbnail) => Promise<void>;

export function checkThumbnailBytes(
  buffer: Buffer,
  contentType: string,
): { ok: true; value: YoutubeThumbnail } | { ok: false; error: string } {
  if (!isYoutubeThumbnailContentType(contentType)) return { ok: false, error: THUMBNAIL_REQUIREMENT_MESSAGE };
  if (buffer.length === 0 || buffer.length > YOUTUBE_THUMBNAIL_MAX_BYTES) {
    return { ok: false, error: THUMBNAIL_REQUIREMENT_MESSAGE };
  }
  if (detectMagicMimeType(buffer) !== contentType) {
    return { ok: false, error: 'The thumbnail content does not match its content type.' };
  }
  return { ok: true, value: { buffer, contentType } };
}

export async function readThumbnailField(formData: FormData): Promise<YoutubeThumbnail | null> {
  const raw = formData.get(THUMBNAIL_FIELD);
  if (raw === null) return null;
  if (!(raw instanceof File)) throw new ValidationError(THUMBNAIL_REQUIREMENT_MESSAGE, THUMBNAIL_FIELD);
  if (raw.size > YOUTUBE_THUMBNAIL_MAX_BYTES) throw new ValidationError(THUMBNAIL_REQUIREMENT_MESSAGE, THUMBNAIL_FIELD);
  const checked = checkThumbnailBytes(Buffer.from(await raw.arrayBuffer()), raw.type);
  if (!checked.ok) throw new ValidationError(checked.error, THUMBNAIL_FIELD);
  return checked.value;
}

export function classifyThumbnailError(error: unknown): ThumbnailWarningCode {
  return httpStatusOf(error) === 403 ? 'THUMBNAIL_CHANNEL_UNVERIFIED' : 'THUMBNAIL_FAILED';
}

export async function attemptThumbnail(
  context: { accountId: string; videoId: string; thumbnail: YoutubeThumbnail | null },
  run: ThumbnailRun,
): Promise<{ warnings?: ThumbnailWarningCode[] }> {
  const { accountId, videoId, thumbnail } = context;
  if (thumbnail === null) return {};
  try {
    await run(thumbnail);
    return {};
  } catch (error) {
    const code = classifyThumbnailError(error);
    logger.warn('upload-content: thumbnail failed, the video stays published', {
      provider: 'youtube',
      account_id: accountId,
      videoId,
      code,
      error: redactCredentialFragments(error instanceof Error ? error.message : String(error)),
    });
    return { warnings: [code] };
  }
}
