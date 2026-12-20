import { PUBLISH_ACCOUNT_FIELDS, isAiLabelProvider, isTitleProvider } from '@/lib/contracts/providers';
import { appendFirstComment } from '@/lib/first-comment/form-field';
import { URL_INGEST_PROVIDERS, type StoredMediaRef } from '@/lib/publisher/publish-accounts';
import type { SocialProvider } from '@/lib/providers/registry';
import { THUMBNAIL_FIELD } from '@/lib/contracts/thumbnail';
import type { YoutubeThumbnail } from '@/lib/upload/youtube-thumbnail';

export interface ExistingMediaFormFields {
  title: string;
  description: string;
  caption: string;
  tags: string[];
  privacyStatus: string;
  boardId: string;
  accountIds: string[];
  aiLabel: boolean;
  firstComment: string | null;
  publishKey?: string;
}

function fileName(contentType: string): string {
  if (contentType === 'image/png') return 'image.png';
  if (contentType === 'image/jpeg') return 'image.jpg';
  if (contentType === 'video/quicktime') return 'video.mov';
  return 'video.mp4';
}

function thumbnailFile(thumbnail: YoutubeThumbnail): File {
  const name = thumbnail.contentType === 'image/png' ? 'thumbnail.png' : 'thumbnail.jpg';
  return new File([new Uint8Array(thumbnail.buffer)], name, { type: thumbnail.contentType });
}

function appendMedia(
  formData: FormData,
  provider: SocialProvider,
  file: File,
  contentType: string,
  storedRef: StoredMediaRef | null,
): void {
  if (storedRef !== null && URL_INGEST_PROVIDERS.has(provider)) {
    formData.append('storedMediaPath', storedRef.path);
    formData.append('storedMediaBucket', storedRef.bucket);
    formData.append('storedMediaKind', contentType.startsWith('video/') ? 'video' : 'image');
    return;
  }
  formData.append(provider === 'instagram' || provider === 'mastodon' ? 'file' : 'video', file);
}

function appendYoutubeForm(
  formData: FormData,
  fields: ExistingMediaFormFields,
  file: File,
  thumbnail: YoutubeThumbnail | null,
): void {
  formData.append('video', file);
  formData.append('title', fields.title.trim());
  formData.append('description', fields.description.trim());
  formData.append('tags', fields.tags.join(','));
  formData.append('privacyStatus', fields.privacyStatus);
  formData.append('aiLabel', String(fields.aiLabel));
  if (thumbnail !== null) formData.append(THUMBNAIL_FIELD, thumbnailFile(thumbnail));
  for (const accountId of fields.accountIds) formData.append(PUBLISH_ACCOUNT_FIELDS.youtube, accountId);
}

function appendInstagramForm(
  formData: FormData,
  provider: SocialProvider,
  fields: ExistingMediaFormFields,
  file: File,
  contentType: string,
  storedRef: StoredMediaRef | null,
): void {
  appendMedia(formData, provider, file, contentType, storedRef);
  formData.append('caption', fields.caption.trim());
  formData.append('aiLabel', String(fields.aiLabel));
  for (const accountId of fields.accountIds) formData.append(PUBLISH_ACCOUNT_FIELDS.instagram, accountId);
}

export function buildExistingMediaForm(
  provider: SocialProvider,
  fields: ExistingMediaFormFields,
  media: Blob | Buffer,
  contentType: string,
  thumbnail: YoutubeThumbnail | null = null,
  storedRef: StoredMediaRef | null = null,
): FormData {
  const file = new File([media instanceof Blob ? media : new Uint8Array(media)], fileName(contentType), { type: contentType });
  const formData = new FormData();
  formData.append('provider', provider);
  appendFirstComment(formData, provider, fields.firstComment);
  if (provider === 'youtube') {
    appendYoutubeForm(formData, fields, file, thumbnail);
    return formData;
  }
  if (provider === 'instagram') {
    appendInstagramForm(formData, provider, fields, file, contentType, storedRef);
    return formData;
  }
  appendMedia(formData, provider, file, contentType, storedRef);
  if (isAiLabelProvider(provider)) {
    formData.append('aiLabel', String(fields.aiLabel));
  }
  if (isTitleProvider(provider)) {
    formData.append('title', fields.title.trim());
    formData.append('description', fields.description.trim());
  } else {
    formData.append('caption', fields.caption.trim());
    if (provider === 'pinterest') {
      formData.append('title', fields.title.trim());
      formData.append('description', fields.description.trim());
      formData.append('boardId', fields.boardId.trim());
    }
  }
  for (const accountId of fields.accountIds) formData.append(PUBLISH_ACCOUNT_FIELDS[provider], accountId);
  if (provider === 'mastodon' && fields.publishKey !== undefined) formData.append('publishKey', fields.publishKey);
  return formData;
}
