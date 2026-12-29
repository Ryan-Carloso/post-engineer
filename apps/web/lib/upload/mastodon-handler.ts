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
import { detectPublishMedia } from '@/lib/upload/publish-media-file';
import { providerMaxMediaItems } from '@/lib/contracts/providers';

interface MastodonForm {
  accountIds: string[];
  caption: string;
  publishKey: string;
  file: File;
  files: File[];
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
  const files = formData.getAll('file').filter((entry): entry is File => entry instanceof File);
  return {
    ok: true,
    form: {
      accountIds,
      caption: captionRaw.trim(),
      publishKey: publishKeyRaw.trim(),
      file: fileRaw,
      files: files.length > 0 ? files : [fileRaw],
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

async function uploadAllMastodonMedia(
  form: MastodonForm,
  host: string,
  accessToken: string,
  instance: MastodonInstanceInfo,
  signal: AbortSignal | undefined,
): Promise<string[]> {
  const files = form.files.slice(0, providerMaxMediaItems('mastodon'));
  const mediaIds: string[] = [];
  for (const file of files) {
    const detected = await detectPublishMedia(file);
    if (detected === null) throw new MastodonError('content_rejected', 'File must be an MP4 or MOV video, or a JPEG or PNG image', 422);
    if (files.length > 1 && detected.kind !== 'image') {
      throw new MastodonError('content_rejected', 'Carousel posts accept images only', 422);
    }
    validateMastodonMedia(detected.contentType, file.size, instance.limits);
    throwIfAborted(signal);
    const uploadInput = {
      host,
      accessToken,
      bytes: file,
      filename: mediaFilename(file, detected.contentType),
      contentType: detected.contentType,
    };
    const uploaded = signal === undefined
      ? await uploadMastodonMedia(uploadInput)
      : await uploadMastodonMedia(uploadInput, { signal });
    throwIfAborted(signal);
    mediaIds.push(uploaded.id);
  }
  return mediaIds;
}

async function publishMastodonAccount(input: {
  accountId: string;
  form: MastodonForm;
  ownerUserId: string;
  instances: Map<string, Promise<MastodonInstanceInfo>>;
  signal: AbortSignal | undefined;
}): Promise<ContentUploadAccountResult> {
  const { accountId, form, ownerUserId, instances, signal } = input;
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
    const mediaIds = await uploadAllMastodonMedia(form, host, accessToken, instance, signal);
    const [firstMediaId] = mediaIds;
    if (firstMediaId === undefined) {
      throw new MastodonError('transient', 'Mastodon media upload returned no media id.', 502);
    }
    const media = { id: firstMediaId };
    const statusInput = {
      host,
      accessToken,
      status: form.caption,
      mediaIds,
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
  if (form.file.size === 0) return rejected('The media file is empty');
  const media = await detectPublishMedia(form.file);
  throwIfAborted(signal);
  if (media === null) {
    return rejected('File must be an MP4 or MOV video, or a JPEG or PNG image');
  }
  const instances = new Map<string, Promise<MastodonInstanceInfo>>();
  const results = await Promise.all(
    form.accountIds.map((accountId) => {
      throwIfAborted(signal);
      return publishMastodonAccount({
        accountId,
        form,
        ownerUserId,
        instances,
        signal,
      });
    }),
  );
  return { success: results.some((result) => result.success), results };
}
