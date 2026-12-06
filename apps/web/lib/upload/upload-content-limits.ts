import { MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/upload-types';
import { YOUTUBE_THUMBNAIL_MAX_BYTES } from '@/lib/contracts/thumbnail';
import { MULTIPART_OVERHEAD_BYTES } from '@/lib/upload/bounded-form-data';

const MEDIA_FIELDS = ['video', 'file'] as const;

export const UPLOAD_CONTENT_MAX_BODY_BYTES =
  MAX_VIDEO_UPLOAD_BYTES + YOUTUBE_THUMBNAIL_MAX_BYTES + MULTIPART_OVERHEAD_BYTES;

export function hasOversizeMedia(formData: FormData, maxBytes: number = MAX_VIDEO_UPLOAD_BYTES): boolean {
  return MEDIA_FIELDS.some((field) => {
    const entry = formData.get(field);
    return entry instanceof File && entry.size > maxBytes;
  });
}
