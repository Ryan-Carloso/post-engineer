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
  PINTEREST_VIDEO_MAX_BYTES,
  type PinterestPublishResult,
  type PublishPinterestVideoInput,
} from '@/lib/pinterest';
import { reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { accountFailure } from '@/lib/upload/account-error';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import {
  publishCallOf,
  remoteAccountResult,
  remoteCallFor,
  runRemoteSteps,
  type PendingRemote,
  type PublishCall,
} from '@/lib/upload/remote-work';
import { MAX_IMAGE_UPLOAD_BYTES, sniffPublishMedia } from '@/lib/upload/publish-media-file';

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

interface PinterestUpload {
  ownerUserId: string;
  boardId: string;
  title: string;
  description: string;
  aiLabel: boolean;
  coverImageUrl: string | undefined;
  filename: string;
  media: NonNullable<ReturnType<typeof sniffPublishMedia>>;
  call: PublishCall | undefined;
}

async function publishAccount(upload: PinterestUpload, accountId: string): Promise<PinterestAccountResult> {
  const supabase = createSupabaseServiceClient();
  try {
    const accessToken = await getValidPinterestAccessToken(supabase, upload.ownerUserId, accountId);
    const text = { title: upload.title, description: upload.description };
    const published = upload.media.kind === 'image'
      ? await publishPinterestImage({
        accessToken,
        boardId: upload.boardId,
        image: upload.media.buffer,
        contentType: upload.media.contentType,
        aiLabel: upload.aiLabel,
        ...text,
        ...(upload.call === undefined ? {} : { signal: upload.call.signal }),
      })
      : await publishVideo({
        accessToken,
        boardId: upload.boardId,
        video: upload.media.buffer,
        filename: upload.filename,
        contentType: upload.media.contentType,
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
    return accountFailure(accountId, error instanceof Error ? error : new Error('Unknown error'));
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
  if (rawFile.size > PINTEREST_VIDEO_MAX_BYTES) return rejected('Video exceeds the Pinterest 2GB limit');

  const media = sniffPublishMedia(Buffer.from(await rawFile.arrayBuffer()), rawFile.type);
  if (media === null) return rejected('File must be an MP4 or MOV video, or a JPEG or PNG image');
  if (media.kind === 'image' && media.buffer.length > MAX_IMAGE_UPLOAD_BYTES) {
    return rejected('Image exceeds the 8 MB limit');
  }
  const filename = `pinterest_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${media.extension}`;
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
    media,
    call,
  };
  const results: PinterestAccountResult[] = [];
  for (const accountId of accountIds) results.push(await publishAccount(upload, accountId));

  return { success: results.some((result) => result.success), results };
}
