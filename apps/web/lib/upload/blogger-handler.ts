import 'server-only';

import { BloggerError } from '@/lib/errors';
import { createBloggerPost } from '@/lib/blogger';
import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { touchSocialAccountAfterPublish } from '@/lib/upload/touch-social-account';
import { refreshAccountTokenNow } from '@/lib/social-token-refresh-deps';
import { getFreshSocialAccountTokens } from '@/lib/upload/fresh-token';
import { accountFailure } from '@/lib/upload/account-error';
import { rememberDeadCredential, reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import { remoteAccountResult } from '@/lib/upload/remote-work';
import type { ContentUploadAccountResult } from '@/lib/upload/content-upload-result';

export interface BloggerUploadResponse {
  success: boolean;
  results: ContentUploadAccountResult[];
}

function rejected(error: string): BloggerUploadResponse {
  return { success: false, results: [accountFailure('', error, 'content_rejected')] };
}

interface BloggerForm {
  accountIds: string[];
  title: string;
  description: string;
}

type BloggerFormRead = { ok: true; form: BloggerForm } | { ok: false; error: string };

function readBloggerForm(formData: FormData): BloggerFormRead {
  const accountIds = getAccountIdsFromFormData(formData, 'bloggerAccountIds');
  if (accountIds.length === 0) return { ok: false, error: 'At least one Blogger blog is required' };
  const rawMedia = formData.get('video') ?? formData.get('file') ?? formData.get('image');
  if (rawMedia instanceof File || (typeof rawMedia === 'string' && rawMedia.trim() !== '') || rawMedia !== null) {
    return { ok: false, error: 'Blogger posts are text only: remove the media file before publishing' };
  }
  const titleRaw = formData.get('title');
  const title = typeof titleRaw === 'string' ? titleRaw.trim() : '';
  if (title === '') return { ok: false, error: 'A title is required for Blogger posts' };
  const descriptionRaw = formData.get('description');
  const description = typeof descriptionRaw === 'string' ? descriptionRaw.trim() : '';
  if (description === '') return { ok: false, error: 'A description is required for Blogger posts' };
  return { ok: true, form: { accountIds, title, description } };
}

function isReconnectError(error: unknown): boolean {
  if (!(error instanceof BloggerError)) return false;
  return (
    error.code === 'unauthorized' ||
    error.code === 'invalid_grant' ||
    error.code === 'invalid_token' ||
    error.status === 401
  );
}

function forcedRefreshFailure(accountId: string, result: string): ContentUploadAccountResult {
  if (result === 'unauthorized' || result === 'skipped') {
    return accountFailure(accountId, 'Blogger authorization expired. Reconnect the blog.', 'token_expired');
  }
  if (result === 'failed') {
    return accountFailure(accountId, 'Could not refresh the Blogger token right now. Try again shortly.', 'transient');
  }
  return accountFailure(accountId, 'Could not refresh the Blogger token. Reconnect the blog.', 'token_expired');
}

function accessTokenOf(tokens: Record<string, unknown>, accountId: string, ownerUserId: string): string | null {
  const token = tokens.access_token;
  if (typeof token === 'string' && token !== '') return token;
  rememberDeadCredential('blogger', accountId, ownerUserId);
  return null;
}

async function refreshAccessToken(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  ownerUserId: string,
  accountId: string,
  accountRowId: string,
): Promise<{ ok: true; accessToken: string } | { ok: false; failure: ContentUploadAccountResult }> {
  const refresh = await refreshAccountTokenNow(accountRowId);
  if (refresh !== 'refreshed' && refresh !== 'row_changed') {
    return { ok: false, failure: forcedRefreshFailure(accountId, refresh) };
  }
  const refreshed = await getSocialAccountTokens(supabase, ownerUserId, 'blogger', accountId);
  const accessToken = accessTokenOf(refreshed.tokens, accountId, ownerUserId);
  if (accessToken === null) {
    return { ok: false, failure: accountFailure(accountId, 'Blogger token not found', 'token_missing') };
  }
  return { ok: true, accessToken };
}

async function publishBloggerAccount(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  ownerUserId: string,
  accountId: string,
  form: BloggerForm,
): Promise<ContentUploadAccountResult> {
  try {
    const current = await getFreshSocialAccountTokens(supabase, ownerUserId, 'blogger', accountId);
    const initialToken = accessTokenOf(current.tokens, accountId, ownerUserId);
    if (initialToken === null) {
      return accountFailure(accountId, 'Blogger token not found', 'token_missing');
    }
    let accessToken = initialToken;
    const publishOnce = () =>
      createBloggerPost({
        blogId: accountId,
        accessToken,
        title: form.title,
        content: form.description,
      });

    let published;
    try {
      published = await publishOnce();
    } catch (error) {
      if (!isReconnectError(error)) throw error;
      const refreshed = await refreshAccessToken(supabase, ownerUserId, accountId, current.account.id);
      if (!refreshed.ok) return refreshed.failure;
      accessToken = refreshed.accessToken;
      published = await publishOnce();
    }

    await touchSocialAccountAfterPublish(
      '[publish-blogger] last_used_at touch failed after publishing',
      supabase,
      ownerUserId,
      'blogger',
      accountId,
    );
    return {
      accountId,
      success: true,
      postId: published.id,
      permalink: published.url,
      ...(published.selfLink === null ? {} : { videoUrl: published.url }),
    };
  } catch (error) {
    const remote = remoteAccountResult(accountId, error);
    if (remote !== null) return remote;
    logger.warn('upload-content/blogger: one blog failed (continuing with the rest)', {
      account_id: accountId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    reportAccountUnauthorized('blogger', accountId, ownerUserId, error);
    return accountFailure(accountId, error instanceof Error ? error : new Error('Unknown error'));
  }
}

export async function handleBloggerUpload(
  formData: FormData,
  ownerUserId: string,
): Promise<BloggerUploadResponse> {
  const read = readBloggerForm(formData);
  if (!read.ok) return rejected(read.error);
  const supabase = createSupabaseServiceClient();
  const results: ContentUploadAccountResult[] = [];
  for (const accountId of read.form.accountIds) {
    results.push(await publishBloggerAccount(supabase, ownerUserId, accountId, read.form));
  }
  return { success: results.some((result) => result.success), results };
}
