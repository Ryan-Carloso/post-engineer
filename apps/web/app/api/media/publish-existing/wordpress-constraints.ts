import { NextResponse } from 'next/server';

import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { assertWordpressAccountConstraints, mediaConstraintFactsFromUpload } from '@/lib/publisher/account-constraints';
import { PublishPlanError } from '@/lib/publisher/plan';
import type { VideoUploadRow } from '@/lib/videos/signed-upload';
import { releaseAsapLedger, type AsapLedger } from './asap';
import type { PublishExistingContext } from './context';
import type { ImageContentType } from './schema';

const ROUTE = 'POST /api/media/publish-existing';

export async function checkWordpressMediaConstraints(
  supabase: PublishExistingContext['supabase'],
  userId: string,
  accountIds: readonly string[],
  uploadRow: VideoUploadRow | null,
  image: { buffer: Buffer; contentType: ImageContentType } | null,
  ledger: AsapLedger | null,
): Promise<NextResponse | null> {
  try {
    let media = null;
    if (uploadRow !== null) {
      media = mediaConstraintFactsFromUpload(uploadRow);
    } else if (image !== null) {
      media = { kind: 'image' as const, contentType: image.contentType, sizeBytes: image.buffer.length };
    }
    await assertWordpressAccountConstraints(supabase, userId, 'wordpress', accountIds, media);
    return null;
  } catch (error) {
    if (ledger !== null) await releaseAsapLedger(ledger, 'account media constraint failed');
    if (error instanceof PublishPlanError) {
      return apiErrorResponse(400, error.message, {
        route: ROUTE,
        code: ERROR_CODES.VALIDATION_FAILED,
        field: 'media',
      });
    }
    throw error;
  }
}

