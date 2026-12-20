import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { getSocialAccountTokens, touchSocialAccount } from '@/lib/social-accounts';
import { buildGhostPostHtml, parseGhostAdminKey, publishGhostPost, uploadGhostImage } from '@/lib/ghost';
import { accountFailure } from '@/lib/upload/account-error';
import { rememberDeadCredential, reportAccountUnauthorized } from '@/lib/upload/account-unauthorized';
import { getAccountIdsFromFormData } from '@/lib/upload/account-utils';
import { MAX_IMAGE_UPLOAD_BYTES, sniffPublishMedia } from '@/lib/upload/publish-media-file';

interface GhostAccountResult {
  accountId: string;
  success: boolean;
  postId?: string;
  permalink?: string;
  error?: string;
  errorCode?: string;
}

interface GhostUploadResponse {
  success: boolean;
  results: GhostAccountResult[];
}

function rejected(error: string): GhostUploadResponse {
  return { success: false, results: [accountFailure('', error, 'content_rejected')] };
}

export async function handleGhostUpload(
  formData: FormData,
  ownerUserId: string,
): Promise<GhostUploadResponse> {
  const accountIds = getAccountIdsFromFormData(formData, 'ghostAccountIds');
  const title = typeof formData.get('title') === 'string' ? String(formData.get('title')).trim() : '';
  const description =
    typeof formData.get('description') === 'string'
      ? String(formData.get('description')).trim()
      : typeof formData.get('caption') === 'string'
        ? String(formData.get('caption')).trim()
        : '';
  const rawFile = formData.get('video') ?? formData.get('image') ?? formData.get('file');

  if (accountIds.length === 0) return rejected('At least one Ghost site is required');
  if (title === '') return rejected('A title is required');
  if (description === '') return rejected('A description is required');
  const html = buildGhostPostHtml(description);
  if (html === '') return rejected('A description is required');
  if (!(rawFile instanceof File)) return rejected('A featured image is required');
  if (rawFile.size > MAX_IMAGE_UPLOAD_BYTES) return rejected('Image exceeds the 8 MB limit');
  const buffer = Buffer.from(await rawFile.arrayBuffer());
  const media = sniffPublishMedia(buffer, rawFile.type);
  if (media === null || media.kind !== 'image') {
    return rejected('Ghost accepts images only. Upload a JPEG or PNG image instead.');
  }

  const supabase = createSupabaseServiceClient();
  const results: GhostAccountResult[] = [];

  for (const accountId of accountIds) {
    try {
      const { tokens } = await getSocialAccountTokens(supabase, ownerUserId, 'ghost', accountId);
      const rawKey = tokens.access_token;
      if (typeof rawKey !== 'string' || rawKey.trim() === '') {
        rememberDeadCredential('ghost', accountId, ownerUserId);
        results.push(accountFailure(accountId, 'Ghost Admin API key not found', 'token_missing'));
        continue;
      }
      const key = parseGhostAdminKey(rawKey);
      if (key === null) {
        rememberDeadCredential('ghost', accountId, ownerUserId);
        results.push(accountFailure(accountId, 'Ghost Admin API key is invalid', 'token_expired'));
        continue;
      }
      const featureImage = await uploadGhostImage(accountId, key, {
        data: buffer,
        filename: rawFile.name === '' ? `image.${media.extension}` : rawFile.name,
        contentType: media.contentType,
      });
      const post = await publishGhostPost(accountId, key, { title, html, featureImage });
      await touchSocialAccount(supabase, ownerUserId, 'ghost', accountId);
      results.push({
        accountId,
        success: true,
        postId: post.id,
        permalink: post.url,
      });
    } catch (error) {
      reportAccountUnauthorized('ghost', accountId, ownerUserId, error);
      results.push(accountFailure(accountId, error instanceof Error ? error : new Error('Unknown error')));
    }
  }

  return { success: results.some((result) => result.success), results };
}
