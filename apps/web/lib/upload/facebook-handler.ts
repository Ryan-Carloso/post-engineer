import { withCallSignal } from '@/lib/call-signal';
import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { touchSocialAccountAfterPublish } from '@/lib/upload/touch-social-account';
import { getFreshSocialAccountTokens } from '@/lib/upload/fresh-token';
import { publishFacebookMedia, FACEBOOK_TEXT_MAX_CHARS, FACEBOOK_VIDEO_MAX_BYTES } from '@/lib/facebook';
import { isUnsupportedFacebookAiLabelError } from '@/lib/meta-error-code';
import { facebookScheduleParams, facebookScheduleUrl, type FacebookScheduledKind } from '@/lib/native/facebook';
import { accountFailure } from '@/lib/upload/account-error';
import { rememberDeadCredential, reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import { runAfterResponse } from '@/lib/after-response';
import { cleanupPublishMedia } from '@/lib/upload/publish-media';
import { stageFormPublishMedia } from '@/lib/upload/publish-media-file';
import { hasExtraMedia, stageCarouselUrls } from '@/lib/upload/extra-media';

interface FacebookAccountResult {
  accountId: string;
  success: boolean;
  postId?: string;
  permalink?: string;
  error?: string;
  errorCode?: string;
  detail?: string;
}

export interface FacebookUploadResponse {
  success: boolean;
  results: FacebookAccountResult[];
}

function rejected(error: string): FacebookUploadResponse {
  return { success: false, results: [accountFailure('', error, 'content_rejected')] };
}

interface FacebookScheduleInput {
  pageAccessToken: string;
  pageId: string;
  media: { kind: 'video' | 'image'; url: string };
  caption: string;
  publishAt: Date;
  now: Date;
  signal?: AbortSignal;
}

const SCHEDULE_REQUEST_TIMEOUT_MS = 30_000;

function scheduledFields(input: FacebookScheduleInput, kind: FacebookScheduledKind, seconds: number): Record<string, string> {
  const fields: Record<string, string> = { published: 'false', scheduled_publish_time: String(seconds) };
  if (kind === 'video') {
    fields.file_url = input.media.url;
    fields.description = input.caption;
    return fields;
  }
  fields.message = input.caption;
  fields.link = input.media.url;
  return fields;
}

function scheduledPostId(body: unknown): string {
  if (typeof body !== 'object' || body === null || !('id' in body)) {
    throw new Error('Facebook returned no id for the scheduled post');
  }
  const id = (body as { id: unknown }).id;
  if (typeof id !== 'string' || id === '') throw new Error('Facebook returned no id for the scheduled post');
  return id;
}

async function scheduleFacebookPost(input: FacebookScheduleInput): Promise<string> {
  const kind: FacebookScheduledKind = input.media.kind === 'video' ? 'video' : 'feed';
  const params = facebookScheduleParams({ kind, publishAt: input.publishAt, now: input.now });
  if (!params.ok) throw new Error(params.message);
  const response = await fetch(facebookScheduleUrl(input.pageId, kind), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Bearer ${input.pageAccessToken}`,
    },
    body: new URLSearchParams(scheduledFields(input, kind, params.value.scheduled_publish_time)).toString(),
    signal: withCallSignal(input.signal, SCHEDULE_REQUEST_TIMEOUT_MS),
  });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`Facebook refused the scheduled post (HTTP ${response.status})`);
  return scheduledPostId(body);
}

type PublishAtField = { ok: true; value: Date | null } | { ok: false; error: string };

function publishAtOf(formData: FormData): PublishAtField {
  const raw = formData.get('publishAt');
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== 'string' || raw.trim() === '' || Number.isNaN(Date.parse(raw))) {
    return { ok: false, error: 'publishAt must be an ISO date' };
  }
  return { ok: true, value: new Date(raw) };
}

type FacebookFormRead = { ok: true; form: FacebookForm } | { ok: false; error: string };

interface FacebookForm {
  accountIds: string[];
  caption: string;
  aiLabel: boolean;
  publishAt: Date | null;
}

function readFacebookForm(formData: FormData): FacebookFormRead {
  const aiLabelRaw = formData.get('aiLabel');
  if (aiLabelRaw !== null && aiLabelRaw !== 'true' && aiLabelRaw !== 'false') {
    return { ok: false, error: 'Invalid aiLabel. Use "true" or "false"' };
  }
  const schedule = publishAtOf(formData);
  if (!schedule.ok) return { ok: false, error: schedule.error };
  const accountIds = getAccountIdsFromFormData(formData, 'facebookAccountIds');
  if (accountIds.length === 0) return { ok: false, error: 'At least one Facebook Page ID is required' };
  const captionRaw = formData.get('caption');
  if (typeof captionRaw !== 'string' || captionRaw.trim() === '') return { ok: false, error: 'Caption is required' };
  const caption = captionRaw.trim();
  if (caption.length > FACEBOOK_TEXT_MAX_CHARS) {
    return { ok: false, error: `Caption exceeds the Facebook ${FACEBOOK_TEXT_MAX_CHARS}-character limit` };
  }
  return {
    ok: true,
    form: {
      accountIds,
      caption,
      aiLabel: aiLabelRaw === 'true',
      publishAt: schedule.value,
    },
  };
}

interface FacebookAccountInput {
  form: FacebookForm;
  accountId: string;
  media: { kind: 'video' | 'image'; url: string };
  mediaUrls?: string[];
  ownerUserId: string;
  signal?: AbortSignal;
}

async function publishFacebookAccount(input: FacebookAccountInput): Promise<FacebookAccountResult> {
  const { form, accountId, media, ownerUserId } = input;
  const supabase = createSupabaseServiceClient();
  const { tokens } = await getFreshSocialAccountTokens(supabase, ownerUserId, 'facebook', accountId);
  const pageAccessToken = tokens.access_token;
  if (typeof pageAccessToken !== 'string' || pageAccessToken === '') {
    rememberDeadCredential('facebook', accountId, ownerUserId);
    return accountFailure(accountId, 'Facebook Page token not found', 'token_missing');
  }
  if (form.publishAt !== null) {
    const scheduledId = await scheduleFacebookPost({
      pageAccessToken,
      pageId: accountId,
      media,
      caption: form.caption,
      publishAt: form.publishAt,
      now: new Date(),
      signal: input.signal,
    });
    await touchSocialAccountAfterPublish(
      '[publish-facebook] last_used_at touch failed after scheduling',
      supabase,
      ownerUserId,
      'facebook',
      accountId,
    );
    return { accountId, success: true, postId: scheduledId };
  }
  const mediaKind = media.kind === 'image' && input.mediaUrls !== undefined && input.mediaUrls.length > 1 ? 'album' : media.kind;
  const published = await publishFacebookMedia({
    pageAccessToken,
    pageId: accountId,
    media,
    ...(input.mediaUrls === undefined ? {} : { mediaUrls: input.mediaUrls }),
    description: form.caption,
    aiLabel: form.aiLabel,
    signal: input.signal,
    onPermalinkError: (error) => logger.warn('upload-content/facebook: permalink read failed', { account_id: accountId, error: String(error) }),
    onAiLabelError: (error) => {
      if (isUnsupportedFacebookAiLabelError(error)) {
        logger.warn('upload-content/facebook: AI label edit unsupported; the post is live without the AI disclosure', { account_id: accountId, reason: 'facebook_ai_label_unsupported', media_kind: mediaKind });
        return;
      }
      logger.error('upload-content/facebook: AI label edit failed; the post is live without the AI disclosure', error, { account_id: accountId, media_kind: mediaKind });
    },
  });
  await touchSocialAccountAfterPublish(
    '[publish-facebook] last_used_at touch failed after publishing',
    supabase,
    ownerUserId,
    'facebook',
    accountId,
  );
  return {
    accountId,
    success: true,
    postId: published.postId,
    ...(published.permalink === null ? {} : { permalink: published.permalink }),
  };
}

type FacebookMediaPrep =
  | { ok: true; media: { kind: 'image' | 'video'; url: string }; mediaUrls: string[] | undefined; usedArchive: boolean }
  | { ok: false; response: FacebookUploadResponse };

async function prepareFacebookMedia(
  formData: FormData,
  ownerUserId: string,
  form: FacebookForm,
): Promise<FacebookMediaPrep> {
  const staged = await stageFormPublishMedia({
    provider: 'facebook',
    label: 'Facebook',
    rawFile: formData.get('video'),
    storagePathRaw: formData.get('videoStoragePath'),
    ownerUserId,
    maxVideoBytes: FACEBOOK_VIDEO_MAX_BYTES,
    maxVideoLabel: '4GB',
    stored: {
      path: formData.get('storedMediaPath'),
      bucket: formData.get('storedMediaBucket'),
      kind: formData.get('storedMediaKind'),
    },
  });
  if (!staged.ok) return { ok: false, response: rejected(staged.error) };
  const failWithCleanup = async (error: string): Promise<FacebookMediaPrep> => {
    if (!staged.usedArchive) {
      await runAfterResponse('facebook publish media cleanup', () => cleanupPublishMedia('facebook'));
    }
    return { ok: false, response: rejected(error) };
  };
  if (staged.kind !== 'image' && hasExtraMedia(formData, 'video')) {
    return failWithCleanup('Carousel posts accept images only');
  }
  if (form.publishAt !== null && hasExtraMedia(formData, 'video')) {
    return failWithCleanup('Native-scheduled Facebook posts support a single image only');
  }
  let carousel: Awaited<ReturnType<typeof stageCarouselUrls>>;
  try {
    carousel = await stageCarouselUrls(
      formData,
      'facebook',
      ownerUserId,
      'video',
      staged.url,
      staged.kind === 'image' && form.publishAt === null,
    );
  } catch (error) {
    if (!staged.usedArchive) {
      await runAfterResponse('facebook publish media cleanup', () => cleanupPublishMedia('facebook'));
    }
    throw error;
  }
  if (!carousel.ok) return failWithCleanup(carousel.error);
  return {
    ok: true,
    media: { kind: staged.kind, url: staged.url },
    mediaUrls: carousel.urls,
    usedArchive: staged.usedArchive,
  };
}

export async function handleFacebookUpload(
  formData: FormData,
  ownerUserId: string,
  signal?: AbortSignal,
): Promise<FacebookUploadResponse> {
  const read = readFacebookForm(formData);
  if (!read.ok) return rejected(read.error);
  const form = read.form;
  const prep = await prepareFacebookMedia(formData, ownerUserId, form);
  if (!prep.ok) return prep.response;
  const { media, mediaUrls } = prep;

  const results: FacebookAccountResult[] = [];
  for (const accountId of form.accountIds) {
    try {
      results.push(await publishFacebookAccount({ form, accountId, media, ...(mediaUrls === undefined ? {} : { mediaUrls }), ownerUserId, signal }));
    } catch (error) {
      reportAccountUnauthorized('facebook', accountId, ownerUserId, error);
      results.push(accountFailure(accountId, error instanceof Error ? error : new Error('Unknown error')));
    }
  }

  if (!prep.usedArchive) {
    await runAfterResponse('facebook publish media cleanup', () => cleanupPublishMedia('facebook'));
  }

  return { success: results.some((result) => result.success), results };
}
