import 'server-only';

import { HashnodeError } from '@/lib/errors';
import { HASHNODE_IMAGE_MAX_BYTES } from '@/lib/hashnode-limits';
import {
  assertHashnodeContent,
  assertHashnodeTitle,
} from '@/lib/hashnode-markdown';
import { createHashnodePost } from '@/lib/hashnode';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';
import { accountFailure, classifyUploadAccountError } from '@/lib/upload/account-error';
import { rememberDeadCredential, reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import type { ContentUploadAccountResult } from '@/lib/upload/content-upload-result';
import { sniffPublishMedia } from '@/lib/upload/publish-media-file';

export interface HashnodeUploadResponse {
  success: boolean;
  results: ContentUploadAccountResult[];
}

function rejected(error: string): HashnodeUploadResponse {
  const failure = accountFailure('', error, 'content_rejected');
  return { success: false, results: [failure] };
}

interface HashnodeFormInput {
  title: string;
  content: string;
  cover: {
    bytes: Uint8Array;
    contentType: 'image/jpeg' | 'image/png';
  };
}

function safeMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() !== '' ? error.message : fallback;
}

async function readFormInput(formData: FormData): Promise<HashnodeFormInput | HashnodeUploadResponse> {
  const titleRaw = formData.get('title');
  let title: string;
  try {
    title = assertHashnodeTitle(typeof titleRaw === 'string' ? titleRaw : '');
  } catch (error) {
    return rejected(safeMessage(error, 'Hashnode posts require a title.'));
  }
  const contentRaw = [
    formData.get('contentMarkdown'),
    formData.get('description'),
    formData.get('caption'),
  ].find((value): value is string => typeof value === 'string' && value.trim() !== '');
  let content: string;
  try {
    content = assertHashnodeContent(typeof contentRaw === 'string' ? contentRaw : '');
  } catch (error) {
    return rejected(safeMessage(error, 'Hashnode posts require a non-empty body.'));
  }

  const raw = formData.get('video') ?? formData.get('image') ?? formData.get('file');
  if (!(raw instanceof File)) {
    return rejected('Hashnode requires a JPEG or PNG cover image (max 8 MB). Video is not supported.');
  }
  if (raw.type !== '' && raw.type !== 'image/jpeg' && raw.type !== 'image/png') {
    return rejected('Hashnode cover image must be a JPEG or PNG. Video and other media are not supported.');
  }
  if (raw.size > HASHNODE_IMAGE_MAX_BYTES) {
    return rejected(
      `Hashnode cover image exceeds the ${HASHNODE_IMAGE_MAX_BYTES / (1024 * 1024)} MB limit.`,
    );
  }
  const buffer = Buffer.from(await raw.arrayBuffer());
  if (buffer.byteLength > HASHNODE_IMAGE_MAX_BYTES) {
    return rejected(
      `Hashnode cover image exceeds the ${HASHNODE_IMAGE_MAX_BYTES / (1024 * 1024)} MB limit.`,
    );
  }
  const sniffed = sniffPublishMedia(buffer, raw.type);
  if (sniffed === null || sniffed.kind !== 'image') {
    return rejected('Hashnode cover image must be a JPEG or PNG. Video and other media are not supported.');
  }
  return {
    title,
    content,
    cover: {
      bytes: sniffed.buffer,
      contentType: sniffed.contentType,
    },
  };
}

function metadataString(metadata: Record<string, unknown>, key: string): string | null {
  const value = metadata[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function detailOf(error: unknown): string | undefined {
  if (error instanceof HashnodeError && typeof error.detail === 'string' && error.detail !== '') {
    return error.detail;
  }
  return undefined;
}

function retryAfterSecondsOf(error: unknown): number | undefined {
  if (error instanceof HashnodeError && typeof error.retryAfterSeconds === 'number') {
    return error.retryAfterSeconds;
  }
  return undefined;
}

function failedResult(accountId: string, error: unknown): ContentUploadAccountResult {
  const classified = classifyUploadAccountError(error);
  const detail = detailOf(error);
  const retryAfterSeconds = retryAfterSecondsOf(error);
  return {
    accountId,
    success: false,
    error: classified.error,
    errorCode: classified.errorCode,
    ...(detail === undefined ? {} : { detail }),
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  };
}

async function publishAccount(input: {
  ownerUserId: string;
  accountId: string;
  form: HashnodeFormInput;
  signal?: AbortSignal;
}): Promise<ContentUploadAccountResult> {
  const { ownerUserId, accountId, form, signal } = input;
  const supabase = createSupabaseServiceClient();
  try {
    const { tokens, account } = await getSocialAccountTokens(supabase, ownerUserId, 'hashnode', accountId);
    const pat = typeof tokens.access_token === 'string' ? tokens.access_token.trim() : '';
    if (pat === '') {
      rememberDeadCredential('hashnode', accountId, ownerUserId);
      return accountFailure(accountId, 'Hashnode Personal Access Token not found', 'token_missing');
    }
    const publicationUrl = metadataString(account.accountMetadata, 'url');
    const publicationHost = metadataString(account.accountMetadata, 'host');
    const published = await createHashnodePost({
      pat,
      publicationId: accountId,
      publicationUrl,
      publicationHost,
      title: form.title,
      content: form.content,
      coverImage: form.cover,
      ...(signal === undefined ? {} : { signal }),
    });
    await touchSocialAccount(supabase, ownerUserId, 'hashnode', accountId);
    return {
      accountId,
      success: true,
      postId: published.id,
      permalink: published.url,
    };
  } catch (error) {
    reportAccountUnauthorized('hashnode', accountId, ownerUserId, error);
    return failedResult(accountId, error);
  }
}

export async function handleHashnodeUpload(
  formData: FormData,
  ownerUserId: string,
  _logId: string,
  _startTime: number,
  signal?: AbortSignal,
): Promise<HashnodeUploadResponse> {
  const accountIds = getAccountIdsFromFormData(formData, 'hashnodeAccountIds');
  if (accountIds.length === 0) return rejected('At least one Hashnode publication is required');
  const formOrFailure = await readFormInput(formData);
  if ('results' in formOrFailure) return formOrFailure;

  const results: ContentUploadAccountResult[] = [];
  for (const accountId of accountIds) {
    results.push(
      await publishAccount({
        ownerUserId,
        accountId,
        form: formOrFailure,
        ...(signal === undefined ? {} : { signal }),
      }),
    );
  }
  return { success: results.some((result) => result.success), results };
}
