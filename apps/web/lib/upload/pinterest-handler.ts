import crypto from 'crypto';
import { logger } from '@/lib/logger';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { touchSocialAccountAfterPublish } from '@/lib/upload/touch-social-account';
import { getValidPinterestAccessToken } from '@/lib/pinterest-tokens';
import {
  createPinterestVideoPin,
  publishPinterestImage,
  publishPinterestVideo,
  readPinterestMedia,
  uploadPinterestVideo,
  PINTEREST_TITLE_MAX_CHARS,
  PINTEREST_DESCRIPTION_MAX_CHARS,
  type PinterestPublishResult,
  type PublishPinterestVideoInput,
} from '@/lib/pinterest';
import { reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { PinterestError } from '@/lib/errors';
import { accountFailure, providerAccountFailure } from '@/lib/upload/account-error';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import {
  publishCallOf,
  remoteAccountResult,
  remoteCallFor,
  runRemoteSteps,
  type PendingRemote,
  type PublishCall,
} from '@/lib/upload/remote-work';
import { MAX_VIDEO_UPLOAD_BYTES, MAX_VIDEO_UPLOAD_MB } from '@/lib/contracts/videos';
import { MAX_IMAGE_UPLOAD_BYTES, detectPublishMedia } from '@/lib/upload/publish-media-file';

interface PinterestAccountResult {
  accountId: string;
  success: boolean;
  postId?: string;
  permalink?: string;
  error?: string;
  errorCode?: string;
  detail?: string;
  pendingRemote?: PendingRemote;
}

async function publishVideo(
  input: PublishPinterestVideoInput,
  accountId: string,
  call: PublishCall | undefined,
): Promise<PinterestPublishResult> {
  if (call === undefined) return publishPinterestVideo(input);
  return runRemoteSteps<PinterestPublishResult, null>(remoteCallFor(call, accountId), {
    label: 'Pinterest media',
    create: () => uploadPinterestVideo(input),
    check: async (mediaId) => {
      const state = await readPinterestMedia(input.accessToken, mediaId, input.signal);
      return state === 'ready' ? { state, data: null } : { state };
    },
    finish: (mediaId) => createPinterestVideoPin(input, mediaId),
  });
}

export interface PinterestUploadResponse {
  success: boolean;
  results: PinterestAccountResult[];
}

function rejected(error: string): PinterestUploadResponse {
  return { success: false, results: [accountFailure('', error, 'content_rejected')] };
}

type PinterestMedia =
  | { kind: 'video'; contentType: 'video/mp4' | 'video/quicktime'; file: File }
  | { kind: 'image'; contentType: 'image/jpeg' | 'image/png'; buffer: Buffer };

type PinterestMediaRead =
  | { ok: true; media: PinterestMedia; extension: string }
  | { ok: false; error: string };

async function parsePinterestMedia(rawFile: File): Promise<PinterestMediaRead> {
  const detected = await detectPublishMedia(rawFile);
  if (detected === null) return { ok: false, error: 'File must be an MP4 or MOV video, or a JPEG or PNG image' };
  if (detected.kind === 'video') {
    if (rawFile.size > MAX_VIDEO_UPLOAD_BYTES) {
      return { ok: false, error: `Video exceeds the ${MAX_VIDEO_UPLOAD_MB} MB limit` };
    }
    return { ok: true, media: { kind: 'video', contentType: detected.contentType, file: rawFile }, extension: detected.extension };
  }
  if (rawFile.size > MAX_IMAGE_UPLOAD_BYTES) return { ok: false, error: 'Image exceeds the 8 MB limit' };
  const buffer = Buffer.from(await rawFile.arrayBuffer());
  return { ok: true, media: { kind: 'image', contentType: detected.contentType, buffer }, extension: detected.extension };
}

interface PinterestUpload {
  ownerUserId: string;
  boardId: string;
  title: string;
  description: string;
  aiLabel: boolean;
  coverImageUrl: string | undefined;
  filename: string;
  media: PinterestMedia;
  call: PublishCall | undefined;
}

async function publishAccount(upload: PinterestUpload, accountId: string): Promise<PinterestAccountResult> {
  const supabase = createSupabaseServiceClient();
  try {
    const accessToken = await getValidPinterestAccessToken(supabase, upload.ownerUserId, accountId);
    const text = { title: upload.title, description: upload.description };
    const media = upload.media;
    const published = media.kind === 'image'
      ? await publishPinterestImage({
        accessToken,
        boardId: upload.boardId,
        image: media.buffer,
        contentType: media.contentType,
        aiLabel: upload.aiLabel,
        ...text,
        ...(upload.call === undefined ? {} : { signal: upload.call.signal }),
      })
      : await publishVideo({
        accessToken,
        boardId: upload.boardId,
        video: media.file,
        filename: upload.filename,
        contentType: media.contentType,
        aiLabel: upload.aiLabel,
        ...text,
        ...(upload.coverImageUrl === undefined ? {} : { coverImageUrl: upload.coverImageUrl }),
        ...(upload.call === undefined ? {} : { signal: upload.call.signal }),
      }, accountId, upload.call);

    await touchSocialAccountAfterPublish(
      '[publish-pinterest] last_used_at touch failed after publishing',
      supabase,
      upload.ownerUserId,
      'pinterest',
      accountId,
    );
    return { accountId, success: true, postId: published.pinId, permalink: published.permalink };
  } catch (error) {
    const remote = remoteAccountResult(accountId, error);
    if (remote !== null) return remote;
    logger.warn('upload-content/pinterest: one account failed (continuing with the rest)', {
      account_id: accountId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    reportAccountUnauthorized('pinterest', accountId, upload.ownerUserId, error);
    return providerAccountFailure(accountId, error instanceof Error ? error : new Error('Unknown error'), PinterestError);
  }
}

export async function handlePinterestUpload(
  formData: FormData,
  ownerUserId: string,
  waits?: PublishCall | AbortSignal,
): Promise<PinterestUploadResponse> {
  const call = publishCallOf(waits);
  const accountIds = getAccountIdsFromFormData(formData, 'pinterestAccountIds');
  const aiLabelRaw = formData.get('aiLabel');
  if (aiLabelRaw !== null && aiLabelRaw !== 'true' && aiLabelRaw !== 'false') {
    return rejected('Invalid aiLabel. Use "true" or "false"');
  }
  const boardIdRaw = formData.get('boardId');
  const titleRaw = formData.get('title');
  const descriptionRaw = formData.get('description');
  const captionRaw = formData.get('caption');
  const coverImageUrlRaw = formData.get('coverImageUrl');
  const rawFile = formData.get('video');

  if (accountIds.length === 0) return rejected('At least one Pinterest account ID is required');
  if (typeof boardIdRaw !== 'string' || boardIdRaw.trim() === '') {
    return rejected('A Pinterest board is required (boardId)');
  }
  const boardId = boardIdRaw.trim();
  const title = typeof titleRaw === 'string' ? titleRaw.trim() : '';
  if (title === '') return rejected('A title is required');
  if (title.length > PINTEREST_TITLE_MAX_CHARS) {
    return rejected(`Title exceeds the Pinterest ${PINTEREST_TITLE_MAX_CHARS}-character limit`);
  }
  const description =
    typeof descriptionRaw === 'string' && descriptionRaw.trim() !== ''
      ? descriptionRaw.trim()
      : typeof captionRaw === 'string'
        ? captionRaw.trim()
        : '';
  if (description === '') return rejected('A description is required');
  if (description.length > PINTEREST_DESCRIPTION_MAX_CHARS) {
    return rejected(`Description exceeds the Pinterest ${PINTEREST_DESCRIPTION_MAX_CHARS}-character limit`);
  }
  if (!(rawFile instanceof File)) return rejected('A video or image file is required');

  const parsed = await parsePinterestMedia(rawFile);
  if (!parsed.ok) return rejected(parsed.error);
  const filename = `pinterest_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${parsed.extension}`;
  const coverImageUrl =
    typeof coverImageUrlRaw === 'string' && coverImageUrlRaw.trim() !== '' ? coverImageUrlRaw.trim() : undefined;

  const upload: PinterestUpload = {
    ownerUserId,
    boardId,
    title,
    description,
    aiLabel: aiLabelRaw === 'true',
    coverImageUrl,
    filename,
    media: parsed.media,
    call,
  };
  const results: PinterestAccountResult[] = [];
  for (const accountId of accountIds) results.push(await publishAccount(upload, accountId));

  return { success: results.some((result) => result.success), results };
}
