import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens } from '@/lib/social-accounts';
import { touchSocialAccountAfterPublish } from '@/lib/upload/touch-social-account';
import {
  LINKEDIN_VIDEO_MAX_BYTES,
  LinkedinPublishResponseError,
  createLinkedInMemberPost,
  createLinkedInOrganizationPost,
  uploadLinkedInImage,
} from '@/lib/linkedin';
import { uploadToCompletion } from '@/lib/upload/resumable/driver';
import { createLinkedInResumableUpload } from '@/lib/upload/resumable/linkedin';
import { attemptFirstComment, readFirstCommentField } from '@/lib/first-comment/attempt';
import { postLinkedInFirstComment } from '@/lib/first-comment/linkedin';
import type { FirstCommentWarningCode } from '@/lib/contracts/first-comment';
import { accountFailure } from '@/lib/upload/account-error';
import { rememberDeadCredential, reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import { MAX_IMAGE_UPLOAD_BYTES, detectPublishMedia } from '@/lib/upload/publish-media-file';
import { providerMaxMediaItems } from '@/lib/contracts/providers';

const ORG_URN_PREFIX = 'urn:li:organization:';

interface LinkedinAccountResult {
  accountId: string;
  success: boolean;
  postId?: string;
  error?: string;
  errorCode?: string;
  detail?: string;
  warnings?: FirstCommentWarningCode[];
}

export interface LinkedinUploadResponse {
  success: boolean;
  results: LinkedinAccountResult[];
}

type LinkedinMediaCheck = { ok: true; isImage: boolean } | { ok: false; error: string };

async function checkLinkedinMedia(rawFile: File): Promise<LinkedinMediaCheck> {
  if (rawFile.size > LINKEDIN_VIDEO_MAX_BYTES) {
    return { ok: false, error: 'LinkedIn video exceeds the 5 GB limit' };
  }
  const media = await detectPublishMedia(rawFile);
  if (media === null) {
    return { ok: false, error: 'File must be an MP4 or MOV video, or a JPEG or PNG image' };
  }
  if (media.kind === 'image' && rawFile.size > MAX_IMAGE_UPLOAD_BYTES) {
    return { ok: false, error: 'Image exceeds the 8 MB limit' };
  }
  return { ok: true, isImage: media.kind === 'image' };
}

type LinkedinImageFiles = { ok: true; files: File[] } | { ok: false; error: string };

async function collectLinkedinImageFiles(formData: FormData, rawFile: File, isImage: boolean): Promise<LinkedinImageFiles> {
  const extraFiles = formData.getAll('video').filter((entry): entry is File => entry instanceof File).slice(1, providerMaxMediaItems('linkedin'));
  if (!isImage) {
    if (extraFiles.length > 0) return { ok: false, error: 'Carousel posts accept images only' };
    return { ok: true, files: [] };
  }
  for (const extra of extraFiles) {
    const extraCheck = await checkLinkedinMedia(extra);
    if (!extraCheck.ok) return { ok: false, error: extraCheck.error };
    if (!extraCheck.isImage) return { ok: false, error: 'Carousel posts accept images only' };
  }
  return { ok: true, files: [rawFile, ...extraFiles] };
}

async function uploadLinkedinMedia(
  accessToken: string,
  ownerUrn: string,
  rawFile: File,
  imageFiles: File[],
  signal?: AbortSignal,
): Promise<string | string[]> {
  if (imageFiles.length > 0) {
    const urns: string[] = [];
    for (const file of imageFiles) {
      urns.push(await uploadLinkedInImage(accessToken, ownerUrn, new Uint8Array(await file.arrayBuffer()), signal));
    }
    if (urns.length > 1) return urns;
    const [single] = urns;
    if (single === undefined) throw new Error('LinkedIn image upload returned no image URN');
    return single;
  }
  const upload = createLinkedInResumableUpload({ accessToken, ownerUrn, contentType: rawFile.type || 'video/mp4' });
  return (await uploadToCompletion(upload, rawFile, signal)).video;
}

export async function handleLinkedinUpload(
  formData: FormData,
  ownerUserId: string,
  signal?: AbortSignal,
): Promise<LinkedinUploadResponse> {
  const accountIds = getAccountIdsFromFormData(formData, 'linkedinAccountIds');
  const firstComment = readFirstCommentField(formData);
  if (!firstComment.ok) {
    return { success: false, results: [accountFailure('', firstComment.error, 'content_rejected')] };
  }
  const captionRaw = formData.get('caption');
  const rawFile = formData.get('video');

  if (accountIds.length === 0) {
    return { success: false, results: [accountFailure('', 'At least one LinkedIn account ID is required', 'content_rejected')] };
  }
  if (typeof captionRaw !== 'string' || captionRaw.trim() === '') {
    return { success: false, results: [accountFailure('', 'Caption is required', 'content_rejected')] };
  }
  if (!(rawFile instanceof File)) {
    return { success: false, results: [accountFailure('', 'A video or image file is required', 'content_rejected')] };
  }
  const mediaCheck = await checkLinkedinMedia(rawFile);
  if (!mediaCheck.ok) {
    return { success: false, results: [accountFailure('', mediaCheck.error, 'content_rejected')] };
  }
  const isImage = mediaCheck.isImage;
  const collected = await collectLinkedinImageFiles(formData, rawFile, isImage);
  if (!collected.ok) {
    return { success: false, results: [accountFailure('', collected.error, 'content_rejected')] };
  }
  const imageFiles = collected.files;
  const supabase = createSupabaseServiceClient();
  const results: LinkedinAccountResult[] = [];

  for (const accountId of accountIds) {
    try {
      const { tokens } = await getSocialAccountTokens(supabase, ownerUserId, 'linkedin', accountId);
      const accessToken = tokens.access_token;

      if (typeof accessToken !== 'string' || accessToken === '') {
        rememberDeadCredential('linkedin', accountId, ownerUserId);
        results.push(accountFailure(accountId, 'LinkedIn token not found', 'token_missing'));
        continue;
      }
      if (typeof tokens.expiry_date === 'number' && Date.now() >= tokens.expiry_date) {
        rememberDeadCredential('linkedin', accountId, ownerUserId);
        results.push(accountFailure(accountId, 'LinkedIn token expired. Please reconnect the account.', 'token_expired'));
        continue;
      }

      const isOrganization = accountId.startsWith(ORG_URN_PREFIX);

      const ownerUrn = isOrganization ? accountId : `urn:li:person:${accountId}`;
      const mediaUrn = await uploadLinkedinMedia(accessToken, ownerUrn, rawFile, imageFiles, signal);

      const postId = isOrganization
        ? await createLinkedInOrganizationPost(accessToken, accountId, mediaUrn, captionRaw.trim(), signal)
        : await createLinkedInMemberPost(accessToken, accountId, mediaUrn, captionRaw.trim(), signal);

      await touchSocialAccountAfterPublish(
        '[publish-linkedin] last_used_at touch failed after publishing',
        supabase,
        ownerUserId,
        'linkedin',
        accountId,
      );
      results.push({
        accountId,
        success: true,
        postId,
        ...(await attemptFirstComment({ provider: 'linkedin', accountId, text: firstComment.text }, async (text) => {
          await postLinkedInFirstComment({ accessToken, actorUrn: ownerUrn, postUrn: postId, text, signal });
          return 'posted';
        })),
      });
    } catch (error) {
      reportAccountUnauthorized('linkedin', accountId, ownerUserId, error);
      const code = error instanceof LinkedinPublishResponseError ? 'publish_unknown' : undefined;
      results.push(accountFailure(accountId, error, code));
    }
  }

  return { success: results.some((result) => result.success), results };
}
