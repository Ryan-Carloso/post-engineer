import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { touchSocialAccountAfterPublish } from '@/lib/upload/touch-social-account';
import {
  parseMp4DurationSeconds,
  publishThreespeakUploadedVideo,
  THREESPEAK_VIDEO_MAX_BYTES,
} from '@/lib/threespeak';
import { stepUpload } from '@/lib/upload/resumable/driver';
import { hopState, pendingAfterFailure, type PendingUpload, type UploadHop } from '@/lib/upload/resumable/hop';
import { createThreespeakResumableUpload } from '@/lib/upload/resumable/threespeak';
import { rememberDeadCredential, reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { accountFailure } from '@/lib/upload/account-error';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';

interface ThreespeakAccountResult {
  accountId: string;
  success: boolean;
  postId?: string;
  permalink?: string;
  error?: string;
  errorCode?: string;
  detail?: string;
}

export interface ThreespeakUploadResponse {
  success: boolean;
  results: ThreespeakAccountResult[];
  pending?: PendingUpload[];
}

function rejected(error: string): ThreespeakUploadResponse {
  return { success: false, results: [accountFailure('', error, 'content_rejected')] };
}

interface ThreespeakAccountInput {
  ownerUserId: string;
  accountId: string;
  caption: string;
  filename: string;
  contentType: string;
  file: File;
  buffer: Buffer;
  hop: UploadHop | undefined;
  signal: AbortSignal | undefined;
}

async function publishAccount(input: ThreespeakAccountInput): Promise<{
  result: ThreespeakAccountResult;
  pending: PendingUpload | null;
}> {
  const supabase = createSupabaseServiceClient();
  const { accountId, ownerUserId } = input;
  let finalState: PendingUpload['state'] | undefined;
  try {
    const { tokens } = await getSocialAccountTokens(supabase, ownerUserId, '3speak', accountId);
    const postingKey = tokens.access_token;
    const username = typeof tokens.handle === 'string' ? tokens.handle : null;

    if (typeof postingKey !== 'string' || postingKey === '') {
      rememberDeadCredential('3speak', accountId, ownerUserId);
      return { result: accountFailure(accountId, '3Speak posting key not found', 'token_missing'), pending: null };
    }
    if (username === null || username === '') {
      return { result: accountFailure(accountId, '3Speak Hive username not found', 'token_missing'), pending: null };
    }

    const upload = createThreespeakResumableUpload({
      owner: username,
      filename: input.filename,
      contentType: input.contentType,
    });
    const resumed = input.hop === undefined ? undefined : hopState(input.hop, accountId, 'threespeak');
    const step = await stepUpload(upload, resumed, input.file, input.hop?.deadline);
    if (!step.done) {
      return {
        result: { accountId, success: false, error: 'upload paused at the deadline', errorCode: 'transient' },
        pending: { accountId, state: step.state, reason: 'deadline' },
      };
    }

    finalState = step.result.state;
    const published = await publishThreespeakUploadedVideo({
      username,
      postingKey,
      embedPermlink: step.result.permlink,
      embedUrl: step.result.embedUrl,
      duration: parseMp4DurationSeconds(input.buffer) ?? 0,
      caption: input.caption,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    });

    await touchSocialAccountAfterPublish(
      '[publish-threespeak] last_used_at touch failed after publishing',
      supabase,
      ownerUserId,
      '3speak',
      accountId,
    );
    return {
      result: {
        accountId,
        success: true,
        postId: published.videoId,
        permalink: published.permalink,
      },
      pending: null,
    };
  } catch (error) {
    reportAccountUnauthorized('3speak', accountId, ownerUserId, error);
    let pending: PendingUpload | null = null;
    if (input.hop !== undefined && finalState !== undefined) {
      pending = { accountId, state: finalState, reason: 'failed' };
    } else if (input.hop !== undefined) {
      pending = pendingAfterFailure(accountId, error);
    }
    return {
      result: accountFailure(accountId, error instanceof Error ? error : new Error('Unknown error')),
      pending,
    };
  }
}

export async function handleThreespeakUpload(
  formData: FormData,
  ownerUserId: string,
  waits?: UploadHop | AbortSignal,
  callSignal?: AbortSignal,
): Promise<ThreespeakUploadResponse> {
  const hop: UploadHop | undefined = waits instanceof AbortSignal ? { deadline: waits } : waits;
  const signal = callSignal ?? (waits instanceof AbortSignal ? waits : undefined);
  const accountIds = getAccountIdsFromFormData(formData, 'threespeakAccountIds');
  const captionRaw = formData.get('caption');
  const rawFile = formData.get('video');

  if (accountIds.length === 0) return rejected('At least one 3Speak account is required');
  if (typeof captionRaw !== 'string' || captionRaw.trim() === '') return rejected('Caption is required');
  const caption = captionRaw.trim();
  if (!(rawFile instanceof File)) return rejected('Video file is required');
  if (rawFile.size > THREESPEAK_VIDEO_MAX_BYTES) return rejected('Video exceeds the 3Speak 2GB limit');

  const buffer = Buffer.from(await rawFile.arrayBuffer());
  if (buffer.subarray(4, 8).toString('latin1') !== 'ftyp') return rejected('Video must be an MP4 or MOV file');

  const contentType = rawFile.type === 'video/quicktime' ? 'video/quicktime' : 'video/mp4';
  const results: ThreespeakAccountResult[] = [];
  const pending: PendingUpload[] = [];

  for (const accountId of accountIds) {
    const settled = await publishAccount({
      ownerUserId,
      accountId,
      caption,
      filename: rawFile.name,
      contentType,
      file: rawFile,
      buffer,
      hop,
      signal,
    });
    results.push(settled.result);
    if (settled.pending !== null) pending.push(settled.pending);
  }

  return { success: results.some((result) => result.success), results, ...(hop === undefined ? {} : { pending }) };
}
