import { ValidationError } from '@/lib/errors';
import { MAX_VIDEO_UPLOAD_BYTES, VIDEO_TOO_LARGE_MESSAGE } from '@/lib/contracts/upload-types';
import { readFirstCommentField } from '@/lib/first-comment/attempt';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import { readThumbnailField } from '@/lib/upload/youtube-thumbnail';
import { createVideoMetadata, type YouTubeUploadOptions, type YouTubeVideoMetadata } from '@/lib/youtube';
import { youtubeInsertBody } from '@/lib/upload/resumable/youtube';

interface YoutubeForm {
  video: File;
  accountIds: string[];
  firstCommentText: string | null;
  thumbnail: Awaited<ReturnType<typeof readThumbnailField>>;
  metadata: YouTubeUploadOptions;
  publishAt?: string;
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

function readPublishAt(formData: FormData): string | undefined {
  const raw = formData.get('publishAt');
  if (raw === null) return undefined;
  if (typeof raw !== 'string' || raw.trim() === '' || Number.isNaN(Date.parse(raw))) {
    throw new ValidationError('publishAt must be an ISO date', 'publishAt');
  }
  return new Date(raw).toISOString();
}

export async function readYoutubeForm(formData: FormData): Promise<YoutubeForm> {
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
  const publishAt = readPublishAt(formData);
  return {
    video,
    accountIds,
    firstCommentText: firstComment.text,
    thumbnail,
    metadata,
    ...(publishAt === undefined ? {} : { publishAt }),
  };
}

export function youtubeUploadMetadata(metadata: YouTubeUploadOptions, publishAt: string | undefined): YouTubeVideoMetadata {
  const created = createVideoMetadata(metadata);
  return publishAt === undefined ? created : youtubeInsertBody(created, publishAt);
}
