import { logger } from '@/lib/logger';
import {
  MastodonError,
  abortError,
  createMastodonStatus,
  fetchMastodonInstance,
  isAbortError,
  mastodonIdempotencyKey,
  mastodonInstanceFromMetadata,
  throwIfAborted,
  uploadMastodonMedia,
  validateMastodonMedia,
  mastodonTextFits,
  type MastodonInstanceInfo,
} from '@/lib/mastodon';
import { scrubSecretValues } from '@/lib/scrub-error-text';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { touchSocialAccountAfterPublish } from '@/lib/upload/touch-social-account';
import { accountFailure } from '@/lib/upload/account-error';
import { rememberDeadCredential, reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import type { ContentUploadAccountResult } from '@/lib/upload/content-upload-result';
import { sniffPublishMedia } from '@/lib/upload/publish-media-file';

interface MastodonForm {
  accountIds: string[];
  caption: string;
  publishKey: string;
  file: File;
}

type MastodonFormRead = { ok: true; form: MastodonForm } | { ok: false; error: string };

function readForm(formData: FormData): MastodonFormRead {
  const accountIds = getAccountIdsFromFormData(formData, 'mastodonAccountIds');
  if (accountIds.length === 0) return { ok: false, error: 'At least one Mastodon account ID is required' };
  const captionRaw = formData.get('caption');
  if (typeof captionRaw !== 'string' || captionRaw.trim() === '') {
    return { ok: false, error: 'Caption is required' };
  }
  const publishKeyRaw = formData.get('publishKey');
  if (typeof publishKeyRaw !== 'string' || publishKeyRaw.trim() === '') {
    return { ok: false, error: 'publishKey is required for Mastodon publishing' };
  }
  const fileRaw = formData.get('file');
  if (!(fileRaw instanceof File)) {
    return { ok: false, error: 'A JPEG/PNG image or MP4/MOV video file is required' };
  }
  return {
    ok: true,
    form: {
      accountIds,
      caption: captionRaw.trim(),
      publishKey: publishKeyRaw.trim(),
      file: fileRaw,
    },
  };
}

function rejected(error: string): { success: false; results: ContentUploadAccountResult[] } {
  return { success: false, results: [accountFailure('', error, 'content_rejected')] };
}

function accountErrorResult(
  accountId: string,
  error: unknown,
  idempotencyKey: string,
): ContentUploadAccountResult {
  if (error instanceof MastodonError) {
    const failure = accountFailure(accountId, error);
    return {
      ...failure,
      idempotencyKey,
      ...(error.detail === undefined ? {} : { detail: scrubSecretValues(error.detail) }),
      ...(error.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: error.retryAfterSeconds }),
    };
  }
  return { ...accountFailure(accountId, error), idempotencyKey };
}

function mediaFilename(file: File, contentType: string): string {
  if (file.name !== '') return file.name;
  if (contentType === 'image/png') return 'media.png';
  if (contentType === 'image/jpeg') return 'media.jpg';
  if (contentType === 'video/quicktime') return 'media.mov';
  return 'media.mp4';
}

interface MastodonAccountContext {
  host: string;
  accessToken: string;
  instance: MastodonInstanceInfo;
}

type MastodonAccountContextResult =
  | { ok: true; context: MastodonAccountContext }
  | { ok: false; result: ContentUploadAccountResult };

async function resolveMastodonAccountContext(
  supabase: ReturnType<typeof createSupabaseServiceClient>,
  accountId: string,
  publishKey: string,
  ownerUserId: string,
  instances: Map<string, Promise<MastodonInstanceInfo>>,
  signal: AbortSignal | undefined,
): Promise<MastodonAccountContextResult> {
  const idempotencyKey = mastodonIdempotencyKey(publishKey, accountId);
  throwIfAborted(signal);
  const { tokens, account } = await getSocialAccountTokens(supabase, ownerUserId, 'mastodon', accountId);
  throwIfAborted(signal);
  const accessToken = tokens.access_token;
  if (typeof accessToken !== 'string' || accessToken === '') {
    rememberDeadCredential('mastodon', accountId, ownerUserId);
    return {
      ok: false,
      result: {
        ...accountFailure(accountId, new Error('Mastodon access token not found'), 'token_missing'),
        idempotencyKey,
      },
    };
  }
  const host = mastodonInstanceFromMetadata(account.accountMetadata);
  if (host === null) {
    return {
      ok: false,
      result: {
        ...accountFailure(
          accountId,
          new Error('Mastodon account metadata is missing its instance host. Reconnect the account.'),
          'token_expired',
        ),
        idempotencyKey,
      },
    };
  }
  let instancePromise = instances.get(host);
  if (instancePromise === undefined) {
    instancePromise = signal === undefined ? fetchMastodonInstance(host) : fetchMastodonInstance(host, { signal });
    instances.set(host, instancePromise);
  }
  const instance = await instancePromise;
  throwIfAborted(signal);
  return { ok: true, context: { host, accessToken, instance } };
}

async function publishMastodonAccount(input: {
  accountId: string;
  form: MastodonForm;
  bytes: Buffer;
  contentType: string;
  ownerUserId: string;
  instances: Map<string, Promise<MastodonInstanceInfo>>;
  signal: AbortSignal | undefined;
}): Promise<ContentUploadAccountResult> {
  const { accountId, form, bytes, contentType, ownerUserId, instances, signal } = input;
  const idempotencyKey = mastodonIdempotencyKey(form.publishKey, accountId);
  const supabase = createSupabaseServiceClient();
  try {
    throwIfAborted(signal);
    const resolved = await resolveMastodonAccountContext(
      supabase,
      accountId,
      form.publishKey,
      ownerUserId,
      instances,
      signal,
    );
    if (!resolved.ok) return resolved.result;
    const { host, accessToken, instance } = resolved.context;
    if (!mastodonTextFits(form.caption, {
      maxCharacters: instance.limits.maxCharacters,
      charactersReservedPerUrl: instance.limits.charactersReservedPerUrl,
    })) {
      throw new MastodonError(
        'text_too_long',
        `Mastodon rejected this post: the text exceeds the ${instance.limits.maxCharacters}-character limit of ${host}.`,
        422,
      );
    }
    validateMastodonMedia(contentType, bytes.length, instance.limits);
    throwIfAborted(signal);
    const uploadInput = {
      host,
      accessToken,
      bytes,
      filename: mediaFilename(form.file, contentType),
      contentType,
    };
    const media = signal === undefined
      ? await uploadMastodonMedia(uploadInput)
      : await uploadMastodonMedia(uploadInput, { signal });
    throwIfAborted(signal);
    const statusInput = {
      host,
      accessToken,
      status: form.caption,
      mediaIds: [media.id],
      idempotencyKey,
    };
    const published = signal === undefined
      ? await createMastodonStatus(statusInput)
      : await createMastodonStatus(statusInput, { signal });
    throwIfAborted(signal);
    throwIfAborted(signal);
    await touchSocialAccountAfterPublish(
      '[upload-content/mastodon] last_used_at touch failed after publishing',
      supabase,
      ownerUserId,
      'mastodon',
      accountId,
    );
    throwIfAborted(signal);
    const permalink = published.url ?? published.uri;
    return {
      accountId,
      success: true,
      postId: published.id,
      mediaId: media.id,
      idempotencyKey,
      ...(permalink === null ? {} : { permalink }),
    };
  } catch (error) {
    if (signal?.aborted === true) throw abortError(signal);
    if (isAbortError(error)) throw error;
    reportAccountUnauthorized('mastodon', accountId, ownerUserId, error);
    if (!(error instanceof MastodonError)) {
      logger.warn('[upload-content/mastodon] account publish failed', {
        account_id: accountId,
        error: error instanceof Error ? error.name : 'Error',
      });
    }
    return accountErrorResult(accountId, error, idempotencyKey);
  }
}

export async function handleMastodonUpload(
  formData: FormData,
  ownerUserId: string,
  signal?: AbortSignal,
): Promise<{ success: boolean; results: ContentUploadAccountResult[] }> {
  const read = readForm(formData);
  if (!read.ok) return rejected(read.error);
  const form = read.form;
  throwIfAborted(signal);
  const bytes = Buffer.from(await form.file.arrayBuffer());
  throwIfAborted(signal);
  if (bytes.length === 0) return rejected('The media file is empty');
  const sniffed = sniffPublishMedia(bytes, form.file.type);
  if (sniffed === null) {
    return rejected('File must be an MP4 or MOV video, or a JPEG or PNG image');
  }
  const instances = new Map<string, Promise<MastodonInstanceInfo>>();
  const results = await Promise.all(
    form.accountIds.map((accountId) => {
      throwIfAborted(signal);
      return publishMastodonAccount({
        accountId,
        form,
        bytes,
        contentType: sniffed.contentType,
        ownerUserId,
        instances,
        signal,
      });
    }),
  );
  return { success: results.some((result) => result.success), results };
}
