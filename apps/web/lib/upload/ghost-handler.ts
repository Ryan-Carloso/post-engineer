import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';
import { buildGhostPostHtml, parseGhostAdminKey, publishGhostPost, uploadGhostImage } from '@/lib/ghost';
import { logger } from '@/lib/logger';
import { accountFailure } from '@/lib/upload/account-error';
import { rememberDeadCredential, reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import {
  MAX_IMAGE_UPLOAD_BYTES,
  sniffPublishMedia,
  type PublishMediaFile,
} from '@/lib/upload/publish-media-file';

interface GhostAccountResult {
  accountId: string;
  success: boolean;
  postId?: string;
  permalink?: string;
  error?: string;
  errorCode?: string;
  detail?: string;
  retryAfterSeconds?: number;
}

interface GhostUploadResponse {
  success: boolean;
  results: GhostAccountResult[];
}

type GhostImageMedia = Extract<PublishMediaFile, { kind: 'image' }>;
type SupabaseServiceClient = ReturnType<typeof createSupabaseServiceClient>;

interface GhostUploadInput {
  accountIds: string[];
  title: string;
  html: string;
  buffer: Buffer;
  media: GhostImageMedia;
  filename: string;
}

type ParsedGhostUpload =
  | { ok: true; input: GhostUploadInput }
  | { ok: false; response: GhostUploadResponse };

function rejected(error: string): GhostUploadResponse {
  return { success: false, results: [accountFailure('', error, 'content_rejected')] };
}

function formText(formData: FormData, field: string): string | null {
  const value = formData.get(field);
  return typeof value === 'string' ? value.trim() : null;
}

function readGhostDescription(formData: FormData): string {
  const description = formText(formData, 'description');
  if (description !== null) return description;
  const caption = formText(formData, 'caption');
  if (caption !== null) return caption;
  return '';
}

async function parseGhostUpload(formData: FormData): Promise<ParsedGhostUpload> {
  const accountIds = getAccountIdsFromFormData(formData, 'ghostAccountIds');
  const title = formText(formData, 'title');
  const trimmedTitle = title === null ? '' : title;
  const description = readGhostDescription(formData);
  if (accountIds.length === 0) return { ok: false, response: rejected('At least one Ghost site is required') };
  if (trimmedTitle === '') return { ok: false, response: rejected('A title is required') };
  if (description === '') return { ok: false, response: rejected('A description is required') };
  const html = buildGhostPostHtml(description);
  if (html === '') return { ok: false, response: rejected('A description is required') };
  const rawFile = formData.get('video') ?? formData.get('image') ?? formData.get('file');
  if (!(rawFile instanceof File)) return { ok: false, response: rejected('A featured image is required') };
  if (rawFile.size > MAX_IMAGE_UPLOAD_BYTES) {
    return { ok: false, response: rejected('Image exceeds the 8 MB limit') };
  }
  const buffer = Buffer.from(await rawFile.arrayBuffer());
  const media = sniffPublishMedia(buffer, rawFile.type);
  if (media === null || media.kind !== 'image') {
    return {
      ok: false,
      response: rejected('Ghost accepts images only. Upload a JPEG or PNG image instead.'),
    };
  }
  const filename = rawFile.name === '' ? `image.${media.extension}` : rawFile.name;
  return { ok: true, input: { accountIds, title: trimmedTitle, html, buffer, media, filename } };
}

async function publishGhostAccount(
  supabase: SupabaseServiceClient,
  ownerUserId: string,
  accountId: string,
  input: GhostUploadInput,
  signal?: AbortSignal,
): Promise<GhostAccountResult> {
  try {
    const { tokens } = await getSocialAccountTokens(supabase, ownerUserId, 'ghost', accountId);
    const rawKey = tokens.access_token;
    if (typeof rawKey !== 'string' || rawKey.trim() === '') {
      rememberDeadCredential('ghost', accountId, ownerUserId);
      return accountFailure(accountId, 'Ghost Admin API key not found', 'token_missing');
    }
    const key = parseGhostAdminKey(rawKey);
    if (key === null) {
      rememberDeadCredential('ghost', accountId, ownerUserId);
      return accountFailure(accountId, 'Ghost Admin API key is invalid', 'token_expired');
    }
    const imageInput = {
      data: input.buffer,
      filename: input.filename,
      contentType: input.media.contentType,
    };
    const featureImage = signal === undefined
      ? await uploadGhostImage(accountId, key, imageInput)
      : await uploadGhostImage(accountId, key, imageInput, { signal });
    const postInput = { title: input.title, html: input.html, featureImage };
    const post = signal === undefined
      ? await publishGhostPost(accountId, key, postInput)
      : await publishGhostPost(accountId, key, postInput, { signal });
    try {
      await touchSocialAccount(supabase, ownerUserId, 'ghost', accountId);
    } catch (error) {
      logger.warn('[publish-ghost] last_used_at touch failed after publishing', {
        account_id: accountId,
        error,
      });
    }
    return {
      accountId,
      success: true,
      postId: post.id,
      permalink: post.url,
    };
  } catch (error) {
    reportAccountUnauthorized('ghost', accountId, ownerUserId, error);
    return accountFailure(accountId, error instanceof Error ? error : new Error('Unknown error'));
  }
}

export async function handleGhostUpload(
  formData: FormData,
  ownerUserId: string,
  signal?: AbortSignal,
): Promise<GhostUploadResponse> {
  const parsed = await parseGhostUpload(formData);
  if (!parsed.ok) return parsed.response;
  const supabase = createSupabaseServiceClient();
  const results: GhostAccountResult[] = [];
  for (const accountId of parsed.input.accountIds) {
    if (signal?.aborted) break;
    const result = await publishGhostAccount(supabase, ownerUserId, accountId, parsed.input, signal);
    results.push(result);
    if (!result.success && signal?.aborted) break;
  }
  return { success: results.some((result) => result.success), results };
}
