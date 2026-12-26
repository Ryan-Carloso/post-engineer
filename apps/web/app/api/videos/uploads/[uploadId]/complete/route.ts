import { NextResponse } from 'next/server';

import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId, attachApiErrorProperties } from '@/lib/api-error-reporting';
import { scrubSecrets } from '@/lib/scrub';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireSupabaseSession } from '@/lib/request-auth';
import {
  VideoUploadError,
  completeVideoUpload,
  createSupabaseVideoUploadStore,
} from '@/lib/videos/signed-upload';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';

const ROUTE = 'POST /api/videos/uploads/[uploadId]/complete';

async function postHandler(
  request: Request,
  context: { params: Promise<{ uploadId: string }> },
): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;

  const limited = await applyRateLimit(request, RATE_LIMITS.signedVideoUpload, auth.userId);
  if (limited) return limited;

  const { uploadId } = await context.params;
  try {
    const completed = await completeVideoUpload(
      createSupabaseVideoUploadStore(),
      createVideoUploadStorage(),
      auth.userId,
      uploadId,
      new Date(),
    );
    const response = NextResponse.json({
      success: true,
      uploadId: completed.uploadId,
      status: completed.status,
      contentType: completed.contentType,
      sizeBytes: completed.sizeBytes,
    });
    attachApiErrorProperties(response, scrubSecrets({ upload_id: completed.uploadId }));
    return response;
  } catch (error) {
    if (error instanceof VideoUploadError) {
      return apiErrorResponse(error.status, error.message, { route: ROUTE, code: error.code });
    }
    throw error;
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
