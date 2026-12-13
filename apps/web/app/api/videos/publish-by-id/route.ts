import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

import { apiErrorResponse } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { ERROR_CODES } from '@/lib/error-codes';
import { ValidationError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireSupabaseSession } from '@/lib/request-auth';
import { assertAccessActive } from '@/lib/access';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { buildUploadErrorResponse } from '@/lib/upload/handlers';
import { gateFailureExtra, pipelineHoldsPublish, resolveDirectPublishGate, resolveLegacyPublishGate, validateDirectPersonaBinding } from '@/lib/pipeline-legacy-publish';
import { syncSlotDispatch } from '@/lib/dispatch/dispatch';
import { seedNativeSlot } from '@/lib/native/seed-wiring';
import { parsePublishBody } from '@/lib/videos/publish-uploaded';
import {
  VideoUploadError,
  createSupabaseVideoUploadStore,
} from '@/lib/videos/signed-upload';
import { assertUploadNotScheduled } from '@/lib/videos/upload-slot-reference';
import { createVideoUploadStorage } from '@/lib/videos/upload-storage';
import { queueDirectPublish } from './direct-slot';

const ROUTE = 'POST /api/videos/publish-by-id';

async function postHandler(request: Request): Promise<NextResponse> {
  const logId = logger.generateLogId();
  const startTime = Date.now();

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;

  const limited = await applyRateLimit(request, RATE_LIMITS.publishById, auth.userId);
  if (limited) return limited;
  const blocked = await assertAccessActive(auth.userId, { route: ROUTE });
  if (blocked) return blocked;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiErrorResponse(400, 'A JSON body with uploadId, provider and accountIds is required.', {
      route: ROUTE,
      code: 'VIDEO_UPLOAD_INVALID_BODY',
      field: 'uploadId',
    });
  }

  try {
    const input = parsePublishBody(body);
    const supabase = createSupabaseServiceClient();
    const personaGate = resolveLegacyPublishGate(auth, input.personaId);
    if (!personaGate.ok) {
      return apiErrorResponse(personaGate.failure.status, personaGate.failure.error, {
        route: ROUTE,
        code: personaGate.failure.code,
        extra: gateFailureExtra(personaGate.failure),
      });
    }
    const gate = await resolveDirectPublishGate(supabase, auth, input.provider, input.accountIds);
    if (!gate.ok) {
      return apiErrorResponse(gate.failure.status, gate.failure.error, {
        route: ROUTE,
        code: gate.failure.code,
        extra: gateFailureExtra(gate.failure),
      });
    }
    if (gate.approvalMode === 'approval') {
      return apiErrorResponse(403, 'Approval-mode API keys cannot publish directly.', { route: ROUTE });
    }
    if (await pipelineHoldsPublish(supabase, auth.userId, input.personaId)) {
      return apiErrorResponse(403, 'This persona holds publishing at a gate: approve the item on the site.', {
        route: ROUTE,
        code: ERROR_CODES.PIPELINE_GATE_OWNER_ONLY,
      });
    }
    const binding = await validateDirectPersonaBinding(supabase, auth.userId, input.personaId, input.provider, input.accountIds);
    if (binding !== null) {
      return apiErrorResponse(binding.failure.status, binding.failure.error, {
        route: ROUTE,
        code: binding.failure.code,
        field: binding.failure.field,
      });
    }
    await assertUploadNotScheduled(supabase, auth.userId, input.uploadId);
    const slot = await queueDirectPublish(
      {
        supabase,
        store: createSupabaseVideoUploadStore(),
        storage: createVideoUploadStorage(),
        syncDispatch: syncSlotDispatch,
        seedNative: seedNativeSlot,
        clock: () => new Date(),
        newId: randomUUID,
      },
      auth.userId,
      input,
      logId,
    );
    return NextResponse.json({ success: true, status: 'queued', provider: input.provider, slot, logId });
  } catch (error) {
    if (error instanceof VideoUploadError) {
      return apiErrorResponse(error.status, error.message, { route: ROUTE, code: error.code });
    }
    if (error instanceof ValidationError) {
      return apiErrorResponse(400, error.message, { route: ROUTE, field: error.field });
    }
    return buildUploadErrorResponse(error, logId, startTime);
  }
}

export const POST = withApiErrorReporting(ROUTE, postHandler, { getUserId: resolveReportingUserId });
