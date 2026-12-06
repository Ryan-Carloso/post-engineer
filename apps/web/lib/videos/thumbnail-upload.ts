import 'server-only';

import {
  THUMBNAIL_REQUIREMENT_MESSAGE,
  YOUTUBE_THUMBNAIL_MAX_BYTES,
  isYoutubeThumbnailContentType,
} from '@/lib/contracts/thumbnail';
import { checkThumbnailBytes, type YoutubeThumbnail } from '@/lib/upload/youtube-thumbnail';
import { VideoUploadError, type VideoUploadRow, type VideoUploadStorage } from '@/lib/videos/signed-upload';

export const THUMBNAIL_INVALID_CODE = 'THUMBNAIL_INVALID';

export function thumbnailRowIssue(row: Pick<VideoUploadRow, 'declared_content_type' | 'detected_content_type' | 'size_bytes'>): string | null {
  const contentType = row.detected_content_type ?? row.declared_content_type;
  if (!isYoutubeThumbnailContentType(contentType)) return THUMBNAIL_REQUIREMENT_MESSAGE;
  if (row.size_bytes !== null && row.size_bytes > YOUTUBE_THUMBNAIL_MAX_BYTES) return THUMBNAIL_REQUIREMENT_MESSAGE;
  return null;
}

async function readThumbnailBytes(storage: VideoUploadStorage, path: string): Promise<Buffer> {
  let file;
  try {
    file = await storage.open(path, YOUTUBE_THUMBNAIL_MAX_BYTES);
  } catch (error) {
    if (error instanceof VideoUploadError && error.status === 413) {
      throw new VideoUploadError(THUMBNAIL_REQUIREMENT_MESSAGE, 400, THUMBNAIL_INVALID_CODE);
    }
    throw error;
  }
  if (file === null) {
    throw new VideoUploadError('No uploaded file was found for the thumbnail upload.', 400, 'VIDEO_UPLOAD_FILE_MISSING');
  }
  try {
    return Buffer.from(await file.blob.arrayBuffer());
  } finally {
    await file.release();
  }
}

export async function readThumbnailUpload(
  storage: VideoUploadStorage,
  row: Pick<VideoUploadRow, 'storage_path' | 'declared_content_type' | 'detected_content_type'>,
): Promise<YoutubeThumbnail> {
  const bytes = await readThumbnailBytes(storage, row.storage_path);
  const contentType = row.detected_content_type ?? row.declared_content_type ?? '';
  const checked = checkThumbnailBytes(bytes, contentType);
  if (!checked.ok) throw new VideoUploadError(checked.error, 400, THUMBNAIL_INVALID_CODE);
  return checked.value;
}
