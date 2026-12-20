import { logger } from '@/lib/logger';
import {
  MastodonError,
  createMastodonStatus,
  fetchMastodonInstance,
  mastodonIdempotencyKey,
  mastodonInstanceFromMetadata,
  uploadMastodonMedia,
  validateMastodonMedia,
  mastodonTextFits,
  type MastodonInstanceInfo,
} from '@/lib/mastodon';
import { scrubSecretValues } from '@/lib/scrub-error-text';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';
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

async function publishMastodonAccount(input: {
  accountId: string;
  form: MastodonForm;
  bytes: Buffer;
  contentType: string;
  ownerUserId: string;
  instances: Map<string, Promise<MastodonInstanceInfo>>;
}): Promise<ContentUploadAccountResult> {
  const { accountId, form, bytes, contentType, ownerUserId, instances } = input;
  const idempotencyKey = mastodonIdempotencyKey(form.publishKey, accountId);
  const supabase = createSupabaseServiceClient();
  try {
    const { tokens, account } = await getSocialAccountTokens(supabase, ownerUserId, 'mastodon', accountId);
    const accessToken = tokens.access_token;
    if (typeof accessToken !== 'string' || accessToken === '') {
      rememberDeadCredential('mastodon', accountId, ownerUserId);
      return {
        ...accountFailure(accountId, new Error('Mastodon access token not found'), 'token_missing'),
        idempotencyKey,
      };
    }
    const host = mastodonInstanceFromMetadata(account.accountMetadata);
    if (host === null) {
      return {
        ...accountFailure(
          accountId,
          new Error('Mastodon account metadata is missing its instance host. Reconnect the account.'),
          'token_expired',
        ),
        idempotencyKey,
      };
    }
    let instancePromise = instances.get(host);
    if (instancePromise === undefined) {
      instancePromise = fetchMastodonInstance(host);
      instances.set(host, instancePromise);
    }
    const instance = await instancePromise;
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
    const media = await uploadMastodonMedia({
      host,
      accessToken,
      bytes,
      filename: form.file.name === '' ? `media.${contentType === 'image/png' ? 'png' : contentType === 'image/jpeg' ? 'jpg' : contentType === 'video/quicktime' ? 'mov' : 'mp4'}` : form.file.name,
      contentType,
    });
    const published = await createMastodonStatus({
      host,
      accessToken,
      status: form.caption,
      mediaIds: [media.id],
      idempotencyKey,
    });
    await touchSocialAccount(supabase, ownerUserId, 'mastodon', accountId);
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
    reportAccountUnauthorized('mastodon', accountId, ownerUserId, error);
    if (!(error instanceof MastodonError)) {
      logger.warn('[upload-content/mastodon] account publish failed', {
        accountId,
        error: error instanceof Error ? error.name : 'Error',
      });
    }
    return accountErrorResult(accountId, error, idempotencyKey);
  }
}

export async function handleMastodonUpload(
  formData: FormData,
  ownerUserId: string,
  _signal?: AbortSignal,
): Promise<{ success: boolean; results: ContentUploadAccountResult[] }> {
  const read = readForm(formData);
  if (!read.ok) return rejected(read.error);
  const form = read.form;
  const bytes = Buffer.from(await form.file.arrayBuffer());
  if (bytes.length === 0) return rejected('The media file is empty');
  const sniffed = sniffPublishMedia(bytes, form.file.type);
  if (sniffed === null) {
    return rejected('File must be an MP4 or MOV video, or a JPEG or PNG image');
  }
  const instances = new Map<string, Promise<MastodonInstanceInfo>>();
  const results: ContentUploadAccountResult[] = [];
  for (const accountId of form.accountIds) {
    results.push(
      await publishMastodonAccount({
        accountId,
        form,
        bytes,
        contentType: sniffed.contentType,
        ownerUserId,
        instances,
      }),
    );
  }
  return { success: results.some((result) => result.success), results };
}
