import 'server-only';

import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';
import { getFreshSocialAccountTokens } from '@/lib/upload/fresh-token';
import { refreshAccountTokenNow } from '@/lib/social-token-refresh-deps';
import { TumblrError } from '@/lib/errors';
import {
  assertTumblrMediaAllowed,
  assertTumblrTextAllowed,
  createTumblrPost,
  type TumblrPostMedia,
} from '@/lib/tumblr';
import { accountFailure, classifyUploadAccountError } from '@/lib/upload/account-error';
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
}

function defaultFilenameOf(kind: 'image' | 'video'): string {
  return kind === 'image' ? 'image.jpg' : 'video.mp4';
}

async function readFormMedia(formData: FormData): Promise<TumblrFormMedia | TumblrUploadResponse> {
  const raw = formData.get('video') ?? formData.get('image') ?? formData.get('file');
  if (!(raw instanceof File)) {
    return rejected('Tumblr requires an image (JPEG/PNG) or video (MP4/MOV) file');
  }
  let kind: 'image' | 'video';
  try {
    kind = assertTumblrMediaAllowed(raw.type, raw.size);
  } catch (error) {
    return rejected(error instanceof Error ? error.message : 'Tumblr media is invalid');
  }
  const buffer = Buffer.from(await raw.arrayBuffer());
  return {
    media: {
      bytes: new Blob([buffer], { type: raw.type }),
      contentType: raw.type,
    },
    filename: raw.name === '' ? defaultFilenameOf(kind) : raw.name,
  };
}

function blogIdentityOf(
  account: { providerAccountId: string; accountMetadata: Record<string, unknown> },
): { blogIdentifier: string; blogName: string } {
  const metadata = account.accountMetadata;
  const blogIdentifier =
    typeof metadata.blogIdentifier === 'string' && metadata.blogIdentifier.trim() !== ''
      ? metadata.blogIdentifier.trim()
      : account.providerAccountId;
  const blogName =
    typeof metadata.blogName === 'string' && metadata.blogName.trim() !== ''
      ? metadata.blogName.trim()
      : account.providerAccountId;
  return { blogIdentifier, blogName };
}

function detailOf(error: unknown): string | undefined {
  if (error instanceof TumblrError && typeof error.detail === 'string' && error.detail !== '') {
    return error.detail;
  }
  return undefined;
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
      ...(signal === undefined ? {} : { signal }),
    });

  let created;
  try {
    created = await attempt();
  } catch (error) {
    if (!(error instanceof TumblrError) || error.status !== 401) throw error;
    const refreshResult = await refreshAccountTokenNow(initial.account.id);
    if (refreshResult === 'failed') {
      throw new TumblrError(
        'transient',
        'Tumblr token refresh is temporarily unavailable. Try again shortly.',
        503,
      );
    }
    if (refreshResult === 'unauthorized') throw error;
    fresh = await getFreshSocialAccountTokens(supabase, ownerUserId, 'tumblr', accountId);
    accessToken = fresh.tokens.access_token;
    if (typeof accessToken !== 'string' || accessToken === '') throw error;
    created = await attempt();
  }

  await touchSocialAccount(supabase, ownerUserId, 'tumblr', accountId);
  return {
    accountId,
    success: true,
    postId: created.id,
    permalink: created.url,
  };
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
    try {
      results.push(
        await publishOne({
          ownerUserId,
          accountId,
          text,
          media,
          ...(signal === undefined ? {} : { signal }),
        }),
      );
    } catch (error) {
      reportAccountUnauthorized('tumblr', accountId, ownerUserId, error);
      const classified = classifyUploadAccountError(error);
      const detail = detailOf(error);
      results.push({
        accountId,
        success: false,
        error: classified.error,
        errorCode: classified.errorCode,
        ...(detail === undefined ? {} : { detail }),
      });
    }
  }
  return { success: results.some((result) => result.success), results };
}
