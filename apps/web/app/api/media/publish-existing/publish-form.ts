import { PUBLISH_ACCOUNT_FIELDS, isAiLabelProvider, isTextOnlyProvider, isTitleProvider, providerMaxMediaItems } from '@/lib/contracts/providers';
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
  if (contentType.startsWith('text/')) return 'post.txt';
  return 'video.mp4';
}

function thumbnailFile(thumbnail: YoutubeThumbnail): File {
  const name = thumbnail.contentType === 'image/png' ? 'thumbnail.png' : 'thumbnail.jpg';
  return new File([new Uint8Array(thumbnail.buffer)], name, { type: thumbnail.contentType });
}

const MEDIA_FIELD_NAMES: Record<SocialProvider, string> = { youtube: 'video', instagram: 'file', bluesky: 'video', linkedin: 'video', threads: 'video', facebook: 'video', pinterest: 'video', '3speak': 'video', fanvue: 'video', telegram: 'video', tumblr: 'video', ghost: 'video', wordpress: 'video', blogger: 'video', mastodon: 'file', devto: 'image', hashnode: 'image' };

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
  formData.append(MEDIA_FIELD_NAMES[provider], file);
}

export interface ExtraFormMedia {
  content: Blob | Buffer;
  contentType: string;
  storedRef: StoredMediaRef | null;
}

function appendExtraMedia(
  formData: FormData,
  provider: SocialProvider,
  primaryContentType: string,
  extras: ExtraFormMedia[],
): void {
  if (!primaryContentType.startsWith('image/')) return;
  const capped = extras.slice(0, Math.max(0, providerMaxMediaItems(provider) - 1));
  for (const extra of capped) {
    if (URL_INGEST_PROVIDERS.has(provider) && extra.storedRef !== null) {
      formData.append('storedMediaPaths', extra.storedRef.path);
      formData.append('storedMediaBuckets', extra.storedRef.bucket);
      continue;
    }
    const file = new File(
      [extra.content instanceof Blob ? extra.content : new Uint8Array(extra.content)],
      fileName(extra.contentType),
      { type: extra.contentType },
    );
    formData.append(MEDIA_FIELD_NAMES[provider], file);
  }
}



function youtubeForm(fields: ExistingMediaFormFields, file: File | null, thumbnail: YoutubeThumbnail | null): FormData {
  if (file === null) throw new Error('media is required to publish to youtube');
  const formData = new FormData();
  formData.append('provider', 'youtube');
  appendFirstComment(formData, 'youtube', fields.firstComment);
  formData.append('video', file);
  formData.append('title', fields.title.trim());
  formData.append('description', fields.description.trim());
  formData.append('tags', fields.tags.join(','));
  formData.append('privacyStatus', fields.privacyStatus);
  formData.append('aiLabel', String(fields.aiLabel));
  if (thumbnail !== null) formData.append(THUMBNAIL_FIELD, thumbnailFile(thumbnail));
  for (const accountId of fields.accountIds) formData.append(PUBLISH_ACCOUNT_FIELDS.youtube, accountId);
  return formData;
}

function instagramForm(
  fields: ExistingMediaFormFields,
  file: File | null,
  contentType: string,
  storedRef: StoredMediaRef | null,
  extras: ExtraFormMedia[] = [],
): FormData {
  if (file === null) throw new Error('media is required to publish to instagram');
  const formData = new FormData();
  formData.append('provider', 'instagram');
  appendFirstComment(formData, 'instagram', fields.firstComment);
  appendMedia(formData, 'instagram', file, contentType, storedRef);
  appendExtraMedia(formData, 'instagram', contentType, extras);
  formData.append('caption', fields.caption.trim());
  formData.append('aiLabel', String(fields.aiLabel));
  for (const accountId of fields.accountIds) formData.append(PUBLISH_ACCOUNT_FIELDS.instagram, accountId);
  return formData;
}

function genericForm(
  provider: SocialProvider,
  fields: ExistingMediaFormFields,
  file: File | null,
  contentType: string,
  storedRef: StoredMediaRef | null,
  textOnly: boolean,
  extras: ExtraFormMedia[] = [],
): FormData {
  const formData = new FormData();
  formData.append('provider', provider);
  appendFirstComment(formData, provider, fields.firstComment);
  if (!textOnly) {
    if (file === null) throw new Error(`media is required to publish to ${provider}`);
    appendMedia(formData, provider, file, contentType, storedRef);
    appendExtraMedia(formData, provider, contentType, extras);
  }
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

export function buildExistingMediaForm(
  provider: SocialProvider,
  fields: ExistingMediaFormFields,
  media: Blob | Buffer | null,
  contentType: string,
  thumbnail: YoutubeThumbnail | null = null,
  storedRef: StoredMediaRef | null = null,
  extras: ExtraFormMedia[] = [],
): FormData {
  const textOnly = isTextOnlyProvider(provider);
  const file =
    textOnly || media === null
      ? null
      : new File([media instanceof Blob ? media : new Uint8Array(media)], fileName(contentType), { type: contentType });
  if (provider === 'youtube') return youtubeForm(fields, file, thumbnail);
  if (provider === 'instagram') return instagramForm(fields, file, contentType, storedRef, extras);
  return genericForm(provider, fields, file, contentType, storedRef, textOnly, extras);
}
