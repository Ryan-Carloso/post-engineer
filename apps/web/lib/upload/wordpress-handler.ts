import { MAX_VIDEO_UPLOAD_BYTES } from '@/lib/contracts/videos';
import { WordpressError } from '@/lib/errors';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { touchSocialAccountAfterPublish } from '@/lib/upload/touch-social-account';
import { accountFailure } from '@/lib/upload/account-error';
import { rememberDeadCredential, reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import { sniffPublishMedia } from '@/lib/upload/publish-media-file';
import {
  createWordpressPost,
  discoverWordpressRestRoot,
  normalizeWordpressSiteUrl,
  uploadWordpressMedia,
  wordpressMediaIssue,
  wordpressPostContentHtml,
  type WordpressDeps,
} from '@/lib/wordpress';
import type { MediaKind } from '@/lib/contracts/providers';

interface WordpressAccountResult {
  accountId: string;
  success: boolean;
  postId?: string;
  permalink?: string;
  mediaId?: string;
  videoUrl?: string;
  error?: string;
  errorCode?: string;
  detail?: string;
  retryAfterSeconds?: number;
}

interface WordpressUploadResponse {
  success: boolean;
  results: WordpressAccountResult[];
}

interface SniffedMedia {
  kind: MediaKind;
  contentType: string;
  buffer: Buffer;
}

interface WordpressFields {
  accountIds: string[];
  title: string;
  description: string;
  rawFile: unknown;
}

interface ParsedWordpressMedia {
  filename: string;
  media: SniffedMedia;
}

function rejected(error: unknown, code?: 'content_rejected'): WordpressUploadResponse {
  const failure = code === undefined
    ? accountFailure('', error)
    : accountFailure('', error, code);
  return { success: false, results: [failure] };
}

function metadataString(metadata: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return null;
}

function withUploadedMediaNote(error: unknown, mediaId: string): unknown {
  if (!(error instanceof WordpressError)) return error;
  const note = `WordPress media ${mediaId} was uploaded to the site library, but the post was not created. Delete the unused media in WordPress or fix the error and retry.`;
  const detail = error.detail === undefined ? note : `${error.detail} | ${note}`;
  return new WordpressError(error.code, `${error.message} ${note}`, {
    statusCode: error.statusCode,
    ...(error.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: error.retryAfterSeconds }),
    ...(error.providerCode === undefined ? {} : { providerCode: error.providerCode }),
    detail,
    ambiguous: error.ambiguous,
    ...(error.cause === undefined ? {} : { cause: error.cause }),
  });
}

function readWordpressFields(
  formData: FormData,
): { ok: true; fields: WordpressFields } | { ok: false; response: WordpressUploadResponse } {
  const accountIds = getAccountIdsFromFormData(formData, 'wordpressAccountIds');
  const titleRaw = formData.get('title');
  const descriptionRaw = formData.get('description');
  if (accountIds.length === 0) {
    return { ok: false, response: rejected('At least one WordPress account is required', 'content_rejected') };
  }
  if (typeof titleRaw !== 'string' || titleRaw.trim() === '') {
    return { ok: false, response: rejected('Title is required', 'content_rejected') };
  }
  if (typeof descriptionRaw !== 'string' || descriptionRaw.trim() === '') {
    return { ok: false, response: rejected('Description is required', 'content_rejected') };
  }
  return {
    ok: true,
    fields: {
      accountIds,
      title: titleRaw.trim(),
      description: descriptionRaw.trim(),
      rawFile: formData.get('video'),
    },
  };
}

async function parseWordpressMedia(
  rawFile: unknown,
): Promise<{ ok: true; parsed: ParsedWordpressMedia } | { ok: false; response: WordpressUploadResponse }> {
  if (!(rawFile instanceof File)) {
    return { ok: false, response: rejected('An image or video file is required', 'content_rejected') };
  }
  if (rawFile.size > MAX_VIDEO_UPLOAD_BYTES) {
    return { ok: false, response: rejected('File exceeds the 200 MB upload limit', 'content_rejected') };
  }
  const buffer = Buffer.from(await rawFile.arrayBuffer());
  const sniffed = sniffPublishMedia(buffer, rawFile.type);
  if (sniffed === null) {
    return {
      ok: false,
      response: rejected('File must be an MP4 or MOV video, or a JPEG or PNG image', 'content_rejected'),
    };
  }
  const media: SniffedMedia = {
    kind: sniffed.kind,
    contentType: sniffed.contentType,
    buffer: sniffed.buffer,
  };
  const productIssue = wordpressMediaIssue({
    kind: media.kind,
    contentType: media.contentType,
    sizeBytes: media.buffer.length,
  });
  if (productIssue !== null) {
    return { ok: false, response: rejected(productIssue, 'content_rejected') };
  }
  return { ok: true, parsed: { filename: rawFile.name, media } };
}

interface WordpressCredentials {
  applicationPassword: string;
  username: string;
  metadata: Record<string, unknown>;
}

function resolveWordpressCredentials(
  tokens: Record<string, unknown>,
  metadata: Record<string, unknown>,
  accountId: string,
  ownerUserId: string,
): { ok: true; credentials: WordpressCredentials } | { ok: false; result: WordpressAccountResult } {
  const applicationPassword = typeof tokens.access_token === 'string' ? tokens.access_token.replace(/\s+/g, '') : '';
  if (applicationPassword === '') {
    rememberDeadCredential('wordpress', accountId, ownerUserId);
    return {
      ok: false,
      result: accountFailure(accountId, 'WordPress Application Password not found. Reconnect the site.', 'token_missing'),
    };
  }
  const username = metadataString(metadata, 'username') ?? metadataString(tokens, 'username');
  if (username === null) {
    rememberDeadCredential('wordpress', accountId, ownerUserId);
    return {
      ok: false,
      result: accountFailure(accountId, 'WordPress username not found. Reconnect the site.', 'token_missing'),
    };
  }
  return { ok: true, credentials: { applicationPassword, username, metadata } };
}

interface WordpressPublishInput {
  supabase: ReturnType<typeof createSupabaseServiceClient>;
  ownerUserId: string;
  accountId: string;
  title: string;
  description: string;
  parsedMedia: ParsedWordpressMedia;
  deps: WordpressDeps;
}

async function publishWordpressAccount(input: WordpressPublishInput): Promise<WordpressAccountResult> {
  const { supabase, ownerUserId, accountId, title, description, parsedMedia, deps } = input;
  const { media, filename } = parsedMedia;
  const { tokens, account } = await getSocialAccountTokens(supabase, ownerUserId, 'wordpress', accountId);
  const resolved = resolveWordpressCredentials(tokens, account.accountMetadata, accountId, ownerUserId);
  if (!resolved.ok) return resolved.result;
  const { applicationPassword, username, metadata } = resolved.credentials;
  const siteUrlRaw = metadataString(metadata, 'siteUrl', 'site_url');
  if (siteUrlRaw === null) {
    throw new WordpressError('invalid_url', 'The connected WordPress account has no site URL. Reconnect the site.');
  }

  const accountIssue = wordpressMediaIssue({
    kind: media.kind,
    contentType: media.contentType,
    sizeBytes: media.buffer.length,
    accountMetadata: metadata,
  });
  if (accountIssue !== null) return accountFailure(accountId, accountIssue, 'content_rejected');

  const siteBase = normalizeWordpressSiteUrl(siteUrlRaw);
  const restRoot = await discoverWordpressRestRoot(siteBase, deps);
  const uploaded = await uploadWordpressMedia({
    restRoot,
    username,
    applicationPassword,
    bytes: media.buffer,
    contentType: media.contentType,
    kind: media.kind,
    filename,
    ...(media.kind === 'image' ? { altText: title } : {}),
    deps,
  });

  const content = wordpressPostContentHtml({
    description,
    mediaKind: media.kind,
    mediaUrl: uploaded.sourceUrl,
    imageAlt: media.kind === 'image' ? title : null,
  });
  let created;
  try {
    created = await createWordpressPost({
      restRoot,
      username,
      applicationPassword,
      title,
      content,
      ...(media.kind === 'image' ? { featuredMediaId: uploaded.id } : {}),
      deps,
    });
  } catch (error) {
    throw withUploadedMediaNote(error, uploaded.id);
  }

  await touchSocialAccountAfterPublish(
    '[publish-wordpress] last_used_at touch failed after publishing',
    supabase,
    ownerUserId,
    'wordpress',
    accountId,
  );
  return {
    accountId,
    success: true,
    postId: created.id,
    permalink: created.link,
    mediaId: uploaded.id,
    videoUrl: uploaded.sourceUrl,
  };
}

export async function handleWordpressUpload(
  formData: FormData,
  ownerUserId: string,
  signal?: AbortSignal,
): Promise<WordpressUploadResponse> {
  const read = readWordpressFields(formData);
  if (!read.ok) return read.response;
  const parsed = await parseWordpressMedia(read.fields.rawFile);
  if (!parsed.ok) return parsed.response;

  const supabase = createSupabaseServiceClient();
  const deps: WordpressDeps = signal === undefined ? {} : { signal };
  const results: WordpressAccountResult[] = [];
  for (const accountId of read.fields.accountIds) {
    try {
      results.push(
        await publishWordpressAccount({
          supabase,
          ownerUserId,
          accountId,
          title: read.fields.title,
          description: read.fields.description,
          parsedMedia: parsed.parsed,
          deps,
        }),
      );
    } catch (error) {
      reportAccountUnauthorized('wordpress', accountId, ownerUserId, error);
      results.push(accountFailure(accountId, error));
    }
  }

  return { success: results.some((result) => result.success), results };
}
