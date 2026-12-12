import { NextResponse } from 'next/server';

import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { assertAccessActive } from '@/lib/access';
import { MintPersonaPhotoUploadBodySchema } from '@/lib/contracts/personas';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireSupabaseSession } from '@/lib/request-auth';
import {
  VideoUploadError,
  createSupabaseVideoUploadStore,
  mintVideoUpload,
  parsePersonaPhotoMintBody,
} from '@/lib/videos/signed-upload';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';

const ROUTE = 'POST /api/persona/photo-upload-url';

function invalidBody(message: string, field: string, code: string): NextResponse {
  return apiErrorResponse(400, message, { route: ROUTE, code, field });
}

async function readJsonBody(request: Request): Promise<unknown> {
  try {
    const body: unknown = await request.json();
    return body ?? undefined;
  } catch {
    return undefined;
  }
}

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;

  const limited = await applyRateLimit(request, RATE_LIMITS.signedVideoUpload, auth.userId);
  if (limited) return limited;
  const blocked = await assertAccessActive(auth.userId, { route: ROUTE });
  if (blocked) return blocked;

  const body = await readJsonBody(request);
  if (body === undefined) {
    return invalidBody('A JSON body with contentType and sizeBytes is required.', 'contentType', 'VIDEO_UPLOAD_INVALID_BODY');
  }
  const parsed = MintPersonaPhotoUploadBodySchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path[0] === 'sizeBytes' ? 'sizeBytes' : 'contentType';
    const tooLarge = issue?.code === 'too_big';
    if (tooLarge) return apiErrorResponse(413, issue.message, { route: ROUTE, code: 'VIDEO_UPLOAD_TOO_LARGE', field });
    return invalidBody(issue?.message ?? 'Invalid body.', field, 'VIDEO_UPLOAD_INVALID_BODY');
  }

  try {
    const minted = await mintVideoUpload(
      createSupabaseVideoUploadStore(),
      createVideoUploadStorage(),
      auth.userId,
      parsePersonaPhotoMintBody(parsed.data),
      new Date(),
      'persona_photo',
    );
    return NextResponse.json({
      success: true,
      uploadId: minted.uploadId,
      signedUrl: minted.signedUrl,
      expiresAt: minted.expiresAt,
      maxBytes: minted.maxBytes,
    });
  } catch (error) {
    if (error instanceof VideoUploadError) {
      return apiErrorResponse(error.status, error.message, { route: ROUTE, code: error.code });
    }
    throw error;
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
