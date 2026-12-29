import 'server-only';

import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { touchSocialAccountAfterPublish } from '@/lib/upload/touch-social-account';
import { getFreshSocialAccountTokens } from '@/lib/upload/fresh-token';
import { refreshAccountTokenNow } from '@/lib/social-token-refresh-deps';
import { TumblrError } from '@/lib/errors';
import {
  assertTumblrMediaAllowed,
  assertTumblrTextAllowed,
  createTumblrPost,
  normalizeTumblrBlogName,
  type TumblrPostMedia,
} from '@/lib/tumblr';
import { providerMaxMediaItems } from '@/lib/contracts/providers';
import { accountFailure, providerAccountFailure } from '@/lib/upload/account-error';
import { reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import type { ContentUploadAccountResult } from '@/lib/upload/content-upload-result';

export interface TumblrUploadResponse {
  success: boolean;
  results: ContentUploadAccountResult[];
}

function rejected(error: string): TumblrUploadResponse {
  const failure = accountFailure('', error, 'content_rejected');
  return { success: false, results: [failure] };
}

interface TumblrFormMedia {
  media: TumblrPostMedia;
  filename: string;
  items?: TumblrPostMedia[];
}

function defaultFilenameOf(kind: 'image' | 'video'): string {
  return kind === 'image' ? 'image.jpg' : 'video.mp4';
}

function readCarouselItems(formData: FormData, fieldName: string): TumblrPostMedia[] | TumblrUploadResponse | undefined {
  const files = formData
    .getAll(fieldName)
    .filter((entry): entry is File => entry instanceof File)
    .slice(0, providerMaxMediaItems('tumblr'));
  if (files.length <= 1) return undefined;
  const items: TumblrPostMedia[] = [];
  for (const file of files) {
    try {
      if (assertTumblrMediaAllowed(file.type, file.size) !== 'image') {
        return rejected('Tumblr carousel posts accept images only');
      }
    } catch (error) {
      return rejected(error instanceof Error ? error.message : 'Tumblr media is invalid');
    }
    items.push({
      bytes: file,
      contentType: file.type,
      filename: file.name === '' ? defaultFilenameOf('image') : file.name,
    });
  }
  return items;
}

async function readFormMedia(formData: FormData): Promise<TumblrFormMedia | TumblrUploadResponse> {
  const fieldName = ['video', 'image', 'file'].find((name) => formData.get(name) instanceof File) ?? 'video';
  const raw = formData.get(fieldName);
  if (!(raw instanceof File)) {
    return rejected('Tumblr requires an image (JPEG/PNG) or video (MP4/MOV) file');
  }
  let kind: 'image' | 'video';
  try {
    kind = assertTumblrMediaAllowed(raw.type, raw.size);
  } catch (error) {
    return rejected(error instanceof Error ? error.message : 'Tumblr media is invalid');
  }
  let items: TumblrPostMedia[] | undefined;
  if (kind === 'image') {
    const carousel = readCarouselItems(formData, fieldName);
    if (carousel !== undefined && !Array.isArray(carousel)) return carousel;
    items = carousel;
  } else {
    const extraFiles = formData.getAll(fieldName).filter((entry): entry is File => entry instanceof File);
    if (extraFiles.length > 1) {
      return rejected('Carousel posts accept images only');
    }
  }
  return {
    media: {
      bytes: raw,
      contentType: raw.type,
    },
    filename: raw.name === '' ? defaultFilenameOf(kind) : raw.name,
    ...(items === undefined ? {} : { items }),
  };
}

function blogIdentityOf(
  account: { accountMetadata: Record<string, unknown> },
): { blogIdentifier: string; blogName: string } {
  const metadata = account.accountMetadata;
  const blogIdentifier =
    typeof metadata.blogIdentifier === 'string' ? metadata.blogIdentifier.trim() : '';
  if (blogIdentifier === '') {
    throw new TumblrError(
      'unauthorized',
      'Tumblr account is missing its blog identifier. Reconnect the blog.',
      401,
    );
  }
  const blogName = normalizeTumblrBlogName(metadata.blogName);
  if (blogName === null) {
    throw new TumblrError(
      'unauthorized',
      'Tumblr account is missing a valid blog name. Reconnect the blog.',
      401,
    );
  }
  return { blogIdentifier, blogName };
}

async function publishOne(input: {
  ownerUserId: string;
  accountId: string;
  text: string;
  media: TumblrFormMedia;
  signal?: AbortSignal;
}): Promise<ContentUploadAccountResult> {
  const { ownerUserId, accountId, text, media, signal } = input;
  const supabase = createSupabaseServiceClient();
  const initial = await getSocialAccountTokens(supabase, ownerUserId, 'tumblr', accountId);
  if (typeof initial.tokens.access_token !== 'string' || initial.tokens.access_token === '') {
    throw new TumblrError('invalid_token', 'Tumblr account has no access token. Reconnect the blog.', 401);
  }
  const { blogIdentifier, blogName } = blogIdentityOf(initial.account);
  let fresh = await getFreshSocialAccountTokens(supabase, ownerUserId, 'tumblr', accountId);
  let accessToken = fresh.tokens.access_token;
  if (typeof accessToken !== 'string' || accessToken === '') {
    throw new TumblrError('invalid_token', 'Tumblr account has no access token. Reconnect the blog.', 401);
  }
  const attempt = () =>
    createTumblrPost({
      blogIdentifier,
      blogName,
      accessToken,
      text,
      media: {
        ...media.media,
        filename: media.filename,
      },
      ...(media.items === undefined ? {} : { mediaItems: media.items }),
      ...(signal === undefined ? {} : { signal }),
    });

  let created;
  try {
    created = await attempt();
  } catch (error) {
    if (!(error instanceof TumblrError) || error.status !== 401) throw error;
    const failedToken = accessToken;
    const refreshResult = await refreshAccountTokenNow(initial.account.id);
    if (refreshResult === 'unauthorized') throw error;
    if (refreshResult === 'failed') {
      throw new TumblrError(
        'transient',
        'Tumblr token refresh is temporarily unavailable. Try again shortly.',
        503,
      );
    }
    fresh = await getFreshSocialAccountTokens(supabase, ownerUserId, 'tumblr', accountId);
    const refreshedToken = fresh.tokens.access_token;
    if (
      typeof refreshedToken !== 'string' ||
      refreshedToken === '' ||
      refreshedToken === failedToken
    ) {
      throw new TumblrError(
        'transient',
        'Tumblr token refresh did not provide a new access token. Try again shortly.',
        503,
      );
    }
    accessToken = refreshedToken;
    created = await attempt();
  }

  await touchSocialAccountAfterPublish(
    '[publish-tumblr] last_used_at touch failed after publishing',
    supabase,
    ownerUserId,
    'tumblr',
    accountId,
  );
  return {
    accountId,
    success: true,
    postId: created.id,
    permalink: created.url,
  };
}

async function publishAccount(input: {
  ownerUserId: string;
  accountId: string;
  text: string;
  media: TumblrFormMedia;
  signal?: AbortSignal;
}): Promise<ContentUploadAccountResult> {
  try {
    return await publishOne(input);
  } catch (error) {
    reportAccountUnauthorized('tumblr', input.accountId, input.ownerUserId, error);
    return providerAccountFailure(input.accountId, error, TumblrError);
  }
}

export async function handleTumblrUpload(
  formData: FormData,
  ownerUserId: string,
  _logId: string,
  _startTime: number,
  signal?: AbortSignal,
): Promise<TumblrUploadResponse> {
  const accountIds = getAccountIdsFromFormData(formData, 'tumblrAccountIds');
  if (accountIds.length === 0) return rejected('At least one Tumblr blog is required');
  const rawCaption = [formData.get('caption'), formData.get('description'), formData.get('title')]
    .find((value): value is string => typeof value === 'string' && value.trim() !== '');
  let text: string;
  try {
    text = assertTumblrTextAllowed(typeof rawCaption === 'string' ? rawCaption : '');
  } catch (error) {
    return rejected(error instanceof Error ? error.message : 'Tumblr text is invalid');
  }
  const mediaOrFailure = await readFormMedia(formData);
  if (!('media' in mediaOrFailure)) return mediaOrFailure;
  const media = mediaOrFailure;

  const results: ContentUploadAccountResult[] = [];
  for (const accountId of accountIds) {
    results.push(
      await publishAccount({
        ownerUserId,
        accountId,
        text,
        media,
        ...(signal === undefined ? {} : { signal }),
      }),
    );
  }
  return { success: results.some((result) => result.success), results };
}
