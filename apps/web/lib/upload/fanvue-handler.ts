import crypto from 'crypto';
import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { touchSocialAccount } from '@/lib/social-accounts';
import { getValidFanvueAccessToken } from '@/lib/fanvue-tokens';
import { uploadVideoToFanvueVault } from '@/lib/fanvue-media';
import { createFanvuePost, FANVUE_POST_TEXT_MAX_LENGTH } from '@/lib/fanvue-posts';
import { fanvueScheduleFields } from '@/lib/native/fanvue';
import { reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { accountFailure } from '@/lib/upload/account-error';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';

interface FanvueAccountResult {
  accountId: string;
  success: boolean;
  postId?: string;
  error?: string;
  errorCode?: string;
}

export interface FanvueUploadResponse {
  success: boolean;
  results: FanvueAccountResult[];
}

function rejected(error: string): FanvueUploadResponse {
  return { success: false, results: [accountFailure('', error, 'publish_rejected')] };
}

type PublishAtField = { ok: true; value: string | null } | { ok: false; error: string };

function scheduleFieldOf(formData: FormData, now: Date): PublishAtField {
  const raw = formData.get('publishAt');
  if (raw === null) return { ok: true, value: null };
  if (typeof raw !== 'string' || raw.trim() === '' || Number.isNaN(Date.parse(raw))) {
    return { ok: false, error: 'publishAt must be an ISO date' };
  }
  const fields = fanvueScheduleFields({ publishAt: new Date(raw), now });
  if (!fields.ok) return { ok: false, error: fields.message };
  return { ok: true, value: fields.value.publishAt };
}

interface FanvueForm {
  accountIds: string[];
  content: string;
  video: File;
  publishAt: string | null;
}

type FanvueFormRead = { ok: true; form: FanvueForm } | { ok: false; error: string };

function fanvueDescription(formData: FormData): string {
  const descriptionRaw = formData.get('description');
  if (typeof descriptionRaw === 'string' && descriptionRaw.trim() !== '') return descriptionRaw.trim();
  const captionRaw = formData.get('caption');
  return typeof captionRaw === 'string' ? captionRaw.trim() : '';
}

function readFanvueForm(formData: FormData): FanvueFormRead {
  const accountIds = getAccountIdsFromFormData(formData, 'fanvueAccountIds');
  if (accountIds.length === 0) return { ok: false, error: 'At least one Fanvue account ID is required' };
  const titleRaw = formData.get('title');
  const title = typeof titleRaw === 'string' ? titleRaw.trim() : '';
  if (title === '') return { ok: false, error: 'A title is required' };
  const description = fanvueDescription(formData);
  if (description === '') return { ok: false, error: 'A description is required' };
  const rawFile = formData.get('video');
  if (!(rawFile instanceof File)) return { ok: false, error: 'Video file is required' };
  const schedule = scheduleFieldOf(formData, new Date());
  if (!schedule.ok) return { ok: false, error: schedule.error };
  const content = `${title}\n\n${description}`;
  if (content.length > FANVUE_POST_TEXT_MAX_LENGTH) {
    return { ok: false, error: `Post text exceeds ${FANVUE_POST_TEXT_MAX_LENGTH} characters` };
  }
  return { ok: true, form: { accountIds, content, video: rawFile, publishAt: schedule.value } };
}

interface FanvueVideo {
  buffer: Buffer;
  filename: string;
  contentType: 'video/mp4' | 'video/quicktime';
}

type FanvueVideoRead = { ok: true; video: FanvueVideo } | { ok: false; error: string };

async function readFanvueVideo(file: File): Promise<FanvueVideoRead> {
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.subarray(4, 8).toString('latin1') !== 'ftyp') return { ok: false, error: 'Video must be an MP4 file' };
  const contentType = file.type === 'video/quicktime' ? 'video/quicktime' : 'video/mp4';
  const extension = contentType === 'video/quicktime' ? 'mov' : 'mp4';
  const filename = `fanvue_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${extension}`;
  return { ok: true, video: { buffer, filename, contentType } };
}

interface FanvueAccountInput {
  form: FanvueForm;
  video: FanvueVideo;
  accountId: string;
  ownerUserId: string;
  signal?: AbortSignal;
}

async function publishFanvueAccount(input: FanvueAccountInput): Promise<FanvueAccountResult> {
  const supabase = createSupabaseServiceClient();
  const accessToken = await getValidFanvueAccessToken(supabase, input.ownerUserId, input.accountId);
  const mediaUuid = await uploadVideoToFanvueVault({
    accessToken,
    video: input.video.buffer,
    filename: input.video.filename,
    contentType: input.video.contentType,
  });
  const published = await createFanvuePost({
    accessToken,
    mediaUuid,
    text: input.form.content,
    ...(input.form.publishAt === null ? {} : { publishAt: input.form.publishAt }),
    signal: input.signal,
  });
  await touchSocialAccount(supabase, input.ownerUserId, 'fanvue', input.accountId);
  return { accountId: input.accountId, success: true, postId: published.postId };
}

export async function handleFanvueUpload(
  formData: FormData,
  ownerUserId: string,
  signal?: AbortSignal,
): Promise<FanvueUploadResponse> {
  const read = readFanvueForm(formData);
  if (!read.ok) return rejected(read.error);
  const video = await readFanvueVideo(read.form.video);
  if (!video.ok) return rejected(video.error);

  const results: FanvueAccountResult[] = [];
  for (const accountId of read.form.accountIds) {
    try {
      results.push(
        await publishFanvueAccount({
          form: read.form,
          video: video.video,
          accountId,
          ownerUserId,
          signal,
        }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      logger.warn('upload-content/fanvue: one account failed (continuing with the rest)', {
        metadata: { accountId, error: message },
      });
      reportAccountUnauthorized('fanvue', accountId, ownerUserId, error);
      results.push(accountFailure(accountId, error instanceof Error ? error : new Error('Unknown error')));
    }
  }

  return { success: results.some((result) => result.success), results };
}
