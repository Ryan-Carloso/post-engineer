import { BLUESKY_VIDEO_MAX_BYTES, validateVideoForBluesky } from '@/lib/bluesky';
import { providerMaxMediaItems } from '@/lib/contracts/providers';
import { detectPublishMedia } from '@/lib/upload/publish-media-file';

const BLUESKY_IMAGE_MAX_BYTES = 1_000_000;

export type BlueskyPrimary =
  | { ok: true; image: Awaited<ReturnType<typeof detectPublishMedia>> }
  | { ok: false; error: string };

export async function validateBlueskyPrimary(formData: FormData, rawFile: File): Promise<BlueskyPrimary> {
  if (rawFile.size > BLUESKY_VIDEO_MAX_BYTES) {
    return { ok: false, error: 'Bluesky video limit is 100MB.' };
  }
  const media = await detectPublishMedia(rawFile);
  const image = media !== null && media.kind === 'image' ? media : null;
  if (image !== null && rawFile.size > BLUESKY_IMAGE_MAX_BYTES) {
    return { ok: false, error: 'Image exceeds the Bluesky 1 MB limit' };
  }
  if (image === null) {
    const validation = validateVideoForBluesky({
      sizeBytes: rawFile.size,
      durationSeconds: Number(formData.get('durationSeconds') ?? 0),
      mimeType: rawFile.type || 'video/mp4',
    });
    if (!validation.ok) return { ok: false, error: validation.reason };
  }
  return { ok: true, image };
}

export type BlueskyExtraImages =
  | { ok: true; images: { file: File; mimeType: string }[] }
  | { ok: false; error: string };

export async function collectBlueskyExtraImages(formData: FormData, primaryIsImage: boolean): Promise<BlueskyExtraImages> {
  const extraFiles = formData
    .getAll('video')
    .filter((entry): entry is File => entry instanceof File)
    .slice(1, providerMaxMediaItems('bluesky'));
  if (extraFiles.length === 0) return { ok: true, images: [] };
  if (!primaryIsImage) return { ok: false, error: 'Carousel posts accept images only' };
  const images: { file: File; mimeType: string }[] = [];
  for (const extra of extraFiles) {
    const extraMedia = await detectPublishMedia(extra);
    if (extraMedia === null || extraMedia.kind !== 'image') {
      return { ok: false, error: 'Carousel posts accept images only' };
    }
    if (extra.size > BLUESKY_IMAGE_MAX_BYTES) {
      return { ok: false, error: 'Image exceeds the Bluesky 1 MB limit' };
    }
    images.push({ file: extra, mimeType: extraMedia.contentType });
  }
  return { ok: true, images };
}

