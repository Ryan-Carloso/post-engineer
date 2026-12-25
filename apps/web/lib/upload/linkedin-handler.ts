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
import { MAX_IMAGE_UPLOAD_BYTES, sniffPublishMedia } from '@/lib/upload/publish-media-file';

const ORG_URN_PREFIX = 'urn:li:organization:';

interface LinkedinAccountResult {
  accountId: string;
  success: boolean;
  postId?: string;
  error?: string;
  errorCode?: string;
  warnings?: FirstCommentWarningCode[];
}

export interface LinkedinUploadResponse {
  success: boolean;
  results: LinkedinAccountResult[];
}

type LinkedinMediaRead =
  | { ok: true; buffer: Uint8Array; image: boolean; declaredType: string }
  | { ok: false; error: string };

async function readLinkedinMedia(rawFile: File): Promise<LinkedinMediaRead> {
  if (rawFile.size > LINKEDIN_VIDEO_MAX_BYTES) {
    return { ok: false, error: 'LinkedIn video exceeds the 5 GB limit' };
  }
  const buffer = new Uint8Array(await rawFile.arrayBuffer());
  const sniffed = sniffPublishMedia(Buffer.from(buffer), rawFile.type);
  if (sniffed === null) {
    return { ok: false, error: 'File must be an MP4 or MOV video, or a JPEG or PNG image' };
  }
  if (sniffed.kind === 'image' && buffer.length > MAX_IMAGE_UPLOAD_BYTES) {
    return { ok: false, error: 'Image exceeds the 8 MB limit' };
  }
  return { ok: true, buffer, image: sniffed.kind === 'image', declaredType: rawFile.type || 'video/mp4' };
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
  const media = await readLinkedinMedia(rawFile);
  if (!media.ok) {
    return { success: false, results: [accountFailure('', media.error, 'content_rejected')] };
  }
  const { buffer, image: isImage, declaredType } = media;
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
      let mediaUrn: string;
      if (isImage) {
        mediaUrn = await uploadLinkedInImage(accessToken, ownerUrn, buffer, signal);
      } else {
        const upload = createLinkedInResumableUpload({ accessToken, ownerUrn, contentType: declaredType });
        mediaUrn = (await uploadToCompletion(upload, buffer, signal)).video;
      }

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
