import { NextResponse } from 'next/server';

import { runAfterResponse } from '@/lib/after-response';
import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId, attachApiErrorProperties } from '@/lib/api-error-reporting';
import { scrubSecrets } from '@/lib/scrub';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireSupabaseSession } from '@/lib/request-auth';
import { assertAccessActive } from '@/lib/access';
import { sweepExpiredSlotMedia } from '@/lib/publisher/slot-media-sweep';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import {
  VideoUploadError,
  createSupabaseVideoUploadStore,
  mintVideoUpload,
  parseMintBody,
} from '@/lib/videos/signed-upload';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';
import { UPLOAD_CONTENT_TYPES, UPLOAD_CONTENT_TYPE_MESSAGE } from '@/lib/contracts/videos';
import { z } from 'zod';
import { readRequestJson } from '@/lib/request-body';

const mintUploadBodySchema = z.object({
  contentType: z.enum(UPLOAD_CONTENT_TYPES),
  sizeBytes: z.number().int().positive(),
});

function parseMintUploadBody(body: unknown): { contentType: string; sizeBytes: number } | NextResponse {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return apiErrorResponse(400, 'A JSON body with contentType and sizeBytes is required.', {
      route: ROUTE,
      code: 'VIDEO_UPLOAD_INVALID_BODY',
      field: 'contentType',
    });
  }
  const parsed = mintUploadBodySchema.safeParse(body);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    if (field === 'sizeBytes') {
      return apiErrorResponse(400, 'sizeBytes must be a positive integer.', {
        route: ROUTE,
        code: 'VIDEO_UPLOAD_INVALID_SIZE',
        field: 'sizeBytes',
      });
    }
    return apiErrorResponse(400, UPLOAD_CONTENT_TYPE_MESSAGE, {
      route: ROUTE,
      code: 'VIDEO_UPLOAD_INVALID_CONTENT_TYPE',
      field: 'contentType',
    });
  }
  return parsed.data;
}

const ROUTE = 'POST /api/videos/upload-url';
const SLOT_MEDIA_SWEEP_LIMIT = 5;
const SLOT_MEDIA_ALARM_GRACE_MS = 60 * 60 * 1000;

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;

  const limited = await applyRateLimit(request, RATE_LIMITS.signedVideoUpload, auth.userId);
  if (limited) return limited;
  const blocked = await assertAccessActive(auth.userId, { route: ROUTE });
  if (blocked) return blocked;

  const read = await readRequestJson(request, ROUTE, {
    malformed: () => apiErrorResponse(400, 'A JSON body with contentType and sizeBytes is required.', {
      route: ROUTE,
      code: 'VIDEO_UPLOAD_INVALID_BODY',
      field: 'contentType',
    }),
  });
  if (!read.ok) return read.response;
  const body = read.value;

  const validatedBody = parseMintUploadBody(body);
  if (validatedBody instanceof NextResponse) return validatedBody;

  try {
    const input = parseMintBody(validatedBody);
    const now = new Date();
    const minted = await mintVideoUpload(
      createSupabaseVideoUploadStore(),
      createVideoUploadStorage(),
      auth.userId,
      input,
      now,
    );
    await runAfterResponse('expired slot media sweep', () =>
      sweepExpiredSlotMedia(
        createSupabaseServiceClient(),
        new Date(now.getTime() - SLOT_MEDIA_ALARM_GRACE_MS),
        SLOT_MEDIA_SWEEP_LIMIT,
      ),
    );
    const response = NextResponse.json({
      success: true,
      uploadId: minted.uploadId,
      signedUrl: minted.signedUrl,
      token: minted.token,
      storagePath: minted.storagePath,
      expiresAt: minted.expiresAt,
      maxBytes: minted.maxBytes,
    });
    attachApiErrorProperties(response, scrubSecrets({ upload_id: minted.uploadId }));
    return response;
  } catch (error) {
    if (error instanceof VideoUploadError) {
      return apiErrorResponse(error.status, error.message, { route: ROUTE, code: error.code });
    }
    throw error;
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
