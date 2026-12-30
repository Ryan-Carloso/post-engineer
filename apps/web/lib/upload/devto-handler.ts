import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { touchSocialAccountAfterPublish } from '@/lib/upload/touch-social-account';
import { DevtoError } from '@/lib/errors';
import {
  createDevtoArticle,
  DEVTO_IMAGE_MAX_BYTES,
  supportedDevtoImageContentType,
  uploadDevtoImage,
  validateDevtoImage,
} from '@/lib/devto';
import { accountFailure } from '@/lib/upload/account-error';
import { rememberDeadCredential, reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import { sniffPublishMedia } from '@/lib/upload/publish-media-file';

interface DevtoAccountResult {
  accountId: string;
  success: boolean;
  postId?: string;
  permalink?: string;
  error?: string;
  errorCode?: string;
  detail?: string;
  retryAfterSeconds?: number;
}

export interface DevtoUploadResponse {
  success: boolean;
  results: DevtoAccountResult[];
}

function rejected(error: string): DevtoUploadResponse {
  return { success: false, results: [accountFailure('', error, 'content_rejected')] };
}

function formText(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === 'string' ? value.trim() : '';
}

interface DevtoImage {
  buffer: Buffer<ArrayBuffer>;
  filename: string;
  contentType: string;
}

type DevtoImageRead = { ok: true; image: DevtoImage } | { ok: false; error: string };

async function readImage(rawFile: File): Promise<DevtoImageRead> {
  if (rawFile.type.toLowerCase().startsWith('video/')) {
    return { ok: false, error: 'Dev.to does not support video. Publish an image instead.' };
  }
  if (rawFile.size > DEVTO_IMAGE_MAX_BYTES) {
    return { ok: false, error: 'Image exceeds the Dev.to 25 MB limit.' };
  }
  const buffer = Buffer.from(await rawFile.arrayBuffer());
  const sniffed = sniffPublishMedia(buffer, rawFile.type);
  if (sniffed !== null && sniffed.kind === 'video') {
    return { ok: false, error: 'Dev.to does not support video. Publish an image instead.' };
  }
  const declaredName = rawFile.name.trim();
  if (sniffed !== null && sniffed.kind === 'image') {
    const filename = declaredName === '' ? `image.${sniffed.extension}` : declaredName;
    return { ok: true, image: { buffer, filename, contentType: sniffed.contentType } };
  }
  const contentType = supportedDevtoImageContentType(rawFile.type, declaredName);
  if (contentType === null) {
    return { ok: false, error: 'Dev.to accepts JPEG, GIF, PNG, ICO, BMP, DNG and WebP images.' };
  }
  const filename = declaredName === '' ? 'image' : declaredName;
  try {
    validateDevtoImage(new Blob([buffer], { type: contentType }), filename);
  } catch (error) {
    if (error instanceof DevtoError) return { ok: false, error: error.message };
    throw error;
  }
  return { ok: true, image: { buffer, filename, contentType } };
}

interface PublishDevtoAccountInput {
  supabase: ReturnType<typeof createSupabaseServiceClient>;
  ownerUserId: string;
  accountId: string;
  title: string;
  description: string;
  image: DevtoImage;
  signal: AbortSignal | undefined;
}

const DEVTO_WRITE_MAX_ATTEMPTS = 4;
const DEVTO_WRITE_RETRY_FALLBACK_SECONDS = 1;
const DEVTO_WRITE_RETRY_MAX_SECONDS = 5;
const DEVTO_WRITE_RETRY_CUSHION_MS = 200;

function devtoAbortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason;
  return Object.assign(new Error('The operation was aborted'), { name: 'AbortError', code: 'ABORT_ERR' });
}

function shortDevtoRetryDelayMs(error: unknown): number | null {
  if (!(error instanceof DevtoError) || error.code !== 'rate_limited') return null;
  const retryAfter = error.retryAfterSeconds;
  if (retryAfter !== undefined && retryAfter > DEVTO_WRITE_RETRY_MAX_SECONDS) return null;
  const seconds = retryAfter !== undefined && retryAfter > 0 ? retryAfter : DEVTO_WRITE_RETRY_FALLBACK_SECONDS;
  return Math.ceil(seconds * 1000) + DEVTO_WRITE_RETRY_CUSHION_MS;
}

function waitForDevtoRetry(delayMs: number, signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) {
    return new Promise((resolve) => {
      setTimeout(resolve, delayMs);
    });
  }
  if (signal.aborted) return Promise.reject(devtoAbortError(signal));
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(devtoAbortError(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function withShortDevtoRateLimitRetry<T>(
  operation: () => Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const delayMs = shortDevtoRetryDelayMs(error);
      if (delayMs === null || attempt >= DEVTO_WRITE_MAX_ATTEMPTS) throw error;
      await waitForDevtoRetry(delayMs, signal);
    }
  }
}

async function publishDevtoAccount(input: PublishDevtoAccountInput): Promise<DevtoAccountResult> {
  const { supabase, ownerUserId, accountId, title, description, image, signal } = input;
  try {
    const { tokens } = await getSocialAccountTokens(supabase, ownerUserId, 'devto', accountId);
    const apiKey = tokens.access_token;
    if (typeof apiKey !== 'string' || apiKey === '') {
      rememberDeadCredential('devto', accountId, ownerUserId);
      return accountFailure(accountId, 'Dev.to API key not found', 'token_missing');
    }
    const uploaded = await withShortDevtoRateLimitRetry(
      () =>
        uploadDevtoImage({
          apiKey,
          file: new Blob([image.buffer], { type: image.contentType }),
          filename: image.filename,
          ...(signal === undefined ? {} : { signal }),
        }),
      signal,
    );
    const article = await withShortDevtoRateLimitRetry(
      () =>
        createDevtoArticle({
          apiKey,
          title,
          description,
          mainImageUrl: uploaded.url,
          ...(signal === undefined ? {} : { signal }),
        }),
      signal,
    );
    await touchSocialAccountAfterPublish(
      '[publish-devto] last_used_at touch failed after publishing',
      supabase,
      ownerUserId,
      'devto',
      accountId,
    );
    return {
      accountId,
      success: true,
      postId: article.id,
      permalink: article.url,
    };
  } catch (error) {
    reportAccountUnauthorized('devto', accountId, ownerUserId, error);
    const failure = accountFailure(accountId, error instanceof Error ? error : new Error('Unknown error'));
    if (error instanceof DevtoError && error.retryAfterSeconds !== undefined) {
      return { ...failure, retryAfterSeconds: error.retryAfterSeconds };
    }
    return failure;
  }
}

export async function handleDevtoUpload(
  formData: FormData,
  ownerUserId: string,
  signal?: AbortSignal,
): Promise<DevtoUploadResponse> {
  const accountIds = getAccountIdsFromFormData(formData, 'devtoAccountIds');
  const title = formText(formData, 'title');
  const description = formText(formData, 'description') || formText(formData, 'caption');
  const rawFile = formData.get('image') ?? formData.get('video');

  if (accountIds.length === 0) return rejected('At least one Dev.to account ID is required');
  if (title === '') return rejected('A title is required for Dev.to');
  if (description === '') return rejected('A description is required for Dev.to');
  if (!(rawFile instanceof File)) return rejected('An image is required for Dev.to');

  const read = await readImage(rawFile);
  if (!read.ok) return rejected(read.error);
  const image = read.image;

  const supabase = createSupabaseServiceClient();
  const results: DevtoAccountResult[] = [];
  for (const accountId of accountIds) {
    results.push(
      await publishDevtoAccount({
        supabase,
        ownerUserId,
        accountId,
        title,
        description,
        image,
        signal,
      }),
    );
  }

  return { success: results.some((result) => result.success), results };
}
