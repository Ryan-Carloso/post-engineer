import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { touchSocialAccountAfterPublish } from '@/lib/upload/touch-social-account';
import {
  createThreadsContainer,
  publishThreadsContainer,
  publishThreadsMedia,
  readThreadsContainer,
  THREADS_TEXT_MAX_CHARS,
  THREADS_VIDEO_MAX_BYTES,
  type PublishThreadsMediaInput,
  type ThreadsPublishResult,
} from '@/lib/threads';
import { attemptFirstComment, readFirstCommentField } from '@/lib/first-comment/attempt';
import { postThreadsFirstComment } from '@/lib/first-comment/threads';
import type { FirstCommentWarningCode } from '@/lib/contracts/first-comment';
import { accountFailure } from '@/lib/upload/account-error';
import { rememberDeadCredential, reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import { runAfterResponse } from '@/lib/after-response';
import { cleanupPublishMedia } from '@/lib/upload/publish-media';
import { stageFormPublishMedia } from '@/lib/upload/publish-media-file';
import { hasExtraMedia, stageCarouselUrls } from '@/lib/upload/extra-media';
import { getFreshSocialAccountTokens } from '@/lib/upload/fresh-token';
import {
  publishCallOf,
  remoteAccountResult,
  remoteCallFor,
  runRemoteSteps,
  type PendingRemote,
  type PublishCall,
} from '@/lib/upload/remote-work';

interface ThreadsAccountResult {
  accountId: string;
  success: boolean;
  postId?: string;
  permalink?: string;
  error?: string;
  errorCode?: string;
  detail?: string;
  warnings?: FirstCommentWarningCode[];
  pendingRemote?: PendingRemote;
}

export interface ThreadsUploadResponse {
  success: boolean;
  results: ThreadsAccountResult[];
}

async function publishThreads(input: PublishThreadsMediaInput, call: PublishCall | undefined): Promise<ThreadsPublishResult | null> {
  if (call === undefined) return publishThreadsMedia(input);
  const signal = call.signal;
  return runRemoteSteps(remoteCallFor(call, input.userId), {
    label: 'Threads container',
    create: () => createThreadsContainer({ ...input, signal }),
    check: async (id) => {
      const state = await readThreadsContainer(id, input.accessToken, signal);
      return state === 'ready' ? { state, data: null } : { state };
    },
    finish: (id) => publishThreadsContainer({ ...input, signal }, id),
    recovered: () => null,
  });
}

type ThreadsToken = { accessToken: string } | { failure: ThreadsAccountResult };

function liveThreadsToken(
  tokens: { access_token?: unknown; expiry_date?: unknown },
  accountId: string,
  ownerUserId: string,
): ThreadsToken {
  if (typeof tokens.access_token !== 'string' || tokens.access_token === '') {
    rememberDeadCredential('threads', accountId, ownerUserId);
    return { failure: accountFailure(accountId, 'Threads token not found', 'token_missing') };
  }
  if (typeof tokens.expiry_date === 'number' && Date.now() >= tokens.expiry_date) {
    rememberDeadCredential('threads', accountId, ownerUserId);
    return { failure: accountFailure(accountId, 'Threads token expired. Please reconnect the account.', 'token_expired') };
  }
  return { accessToken: tokens.access_token };
}

function rejected(error: string): ThreadsUploadResponse {
  return { success: false, results: [accountFailure('', error, 'content_rejected')] };
}

type ThreadsForm =
  | { error: string }
  | { accountIds: string[]; aiLabel: boolean; caption: string; firstCommentText: string | null; rawFile: FormDataEntryValue | null };

function readThreadsForm(formData: FormData): ThreadsForm {
  const accountIds = getAccountIdsFromFormData(formData, 'threadsAccountIds');
  const aiLabelRaw = formData.get('aiLabel');
  if (aiLabelRaw !== null && aiLabelRaw !== 'true' && aiLabelRaw !== 'false') {
    return { error: 'Invalid aiLabel. Use "true" or "false"' };
  }
  const firstComment = readFirstCommentField(formData);
  if (!firstComment.ok) return { error: firstComment.error };
  const captionRaw = formData.get('caption');
  if (accountIds.length === 0) return { error: 'At least one Threads account ID is required' };
  if (typeof captionRaw !== 'string' || captionRaw.trim() === '') return { error: 'Caption is required' };
  const caption = captionRaw.trim();
  if (caption.length > THREADS_TEXT_MAX_CHARS) {
    return { error: `Caption exceeds the Threads ${THREADS_TEXT_MAX_CHARS}-character limit` };
  }
  return { accountIds, aiLabel: aiLabelRaw === 'true', caption, firstCommentText: firstComment.text, rawFile: formData.get('video') };
}

async function publishThreadsForAccount(input: {
  supabase: ReturnType<typeof createSupabaseServiceClient>;
  call: PublishCall | undefined;
  accountId: string;
  ownerUserId: string;
  media: { kind: 'image' | 'video'; url: string };
  mediaUrls: string[] | undefined;
  caption: string;
  aiLabel: boolean;
  firstCommentText: string | null;
}): Promise<ThreadsAccountResult> {
  const { supabase, call, accountId, ownerUserId } = input;
  try {
    const { tokens } = await getFreshSocialAccountTokens(supabase, ownerUserId, 'threads', accountId);
    const live = liveThreadsToken(tokens, accountId, ownerUserId);
    if ('failure' in live) return live.failure;
    const accessToken = live.accessToken;

    const published = await publishThreads({
      accessToken,
      userId: accountId,
      media: input.media,
      ...(input.mediaUrls === undefined ? {} : { mediaUrls: input.mediaUrls }),
      text: input.caption,
      aiLabel: input.aiLabel,
      onPermalinkError: (error) => logger.warn('upload-content/threads: permalink read failed', { account_id: accountId, error: String(error) }),
    }, call);

    await touchSocialAccountAfterPublish(
      '[publish-threads] last_used_at touch failed after publishing',
      supabase,
      ownerUserId,
      'threads',
      accountId,
    );
    if (published === null) return { accountId, success: true };
    return {
      accountId,
      success: true,
      postId: published.postId,
      ...(published.permalink === null ? {} : { permalink: published.permalink }),
      ...(await attemptFirstComment({ provider: 'threads', accountId, text: input.firstCommentText }, async (text) => {
        await postThreadsFirstComment({
          accessToken,
          userId: accountId,
          postId: published.postId,
          text,
          signal: call?.signal,
        });
        return 'posted';
      })),
    };
  } catch (error) {
    const remote = remoteAccountResult(accountId, error);
    if (remote !== null) return remote;
    reportAccountUnauthorized('threads', accountId, ownerUserId, error);
    return accountFailure(accountId, error);
  }
}

export async function handleThreadsUpload(
  formData: FormData,
  ownerUserId: string,
  waits?: PublishCall | AbortSignal,
): Promise<ThreadsUploadResponse> {
  const call = publishCallOf(waits);
  const form = readThreadsForm(formData);
  if ('error' in form) return rejected(form.error);
  const { accountIds, aiLabel, caption, firstCommentText, rawFile } = form;
  const staged = await stageFormPublishMedia({
    provider: 'threads',
    label: 'Threads',
    rawFile,
    storagePathRaw: formData.get('videoStoragePath'),
    ownerUserId,
    maxVideoBytes: THREADS_VIDEO_MAX_BYTES,
    maxVideoLabel: '1GB',
    stored: {
      path: formData.get('storedMediaPath'),
      bucket: formData.get('storedMediaBucket'),
      kind: formData.get('storedMediaKind'),
    },
  });
  if (!staged.ok) return rejected(staged.error);
  const media = { kind: staged.kind, url: staged.url };
  if (staged.kind !== 'image' && hasExtraMedia(formData, 'video')) {
    if (!staged.usedArchive) {
      await runAfterResponse('threads publish media cleanup', () => cleanupPublishMedia('threads'));
    }
    return rejected('Carousel posts accept images only');
  }
  let carousel: Awaited<ReturnType<typeof stageCarouselUrls>>;
  try {
    carousel = await stageCarouselUrls(formData, 'threads', ownerUserId, 'video', staged.url, staged.kind === 'image');
  } catch (error) {
    if (!staged.usedArchive) {
      await runAfterResponse('threads publish media cleanup', () => cleanupPublishMedia('threads'));
    }
    throw error;
  }
  if (!carousel.ok) {
    if (!staged.usedArchive) {
      await runAfterResponse('threads publish media cleanup', () => cleanupPublishMedia('threads'));
    }
    return rejected(carousel.error);
  }
  const mediaUrls = carousel.urls;

  const supabase = createSupabaseServiceClient();
  const results: ThreadsAccountResult[] = [];

  for (const accountId of accountIds) {
    results.push(
      await publishThreadsForAccount({
        supabase,
        call,
        accountId,
        ownerUserId,
        media,
        mediaUrls,
        caption,
        aiLabel,
        firstCommentText,
      }),
    );
  }

  if (!staged.usedArchive) {
    await runAfterResponse('threads publish media cleanup', () => cleanupPublishMedia('threads'));
  }

  return { success: results.some((result) => result.success), results };
}
