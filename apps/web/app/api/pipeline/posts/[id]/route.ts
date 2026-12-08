import { NextResponse } from 'next/server';
import { serializeCause } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { logger } from '@/lib/logger';
import { pipelineCaller } from '@/lib/pipeline-caller';

import { isUuid } from '@/lib/pipeline-permissions';
import { pipelineFailureResponse } from '@/lib/pipeline-http';
import { updatePipelinePost } from '@/lib/pipeline-posts';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { PIPELINE_STATUSES } from '@/lib/pipeline-contract';
import { z } from 'zod';

const updatePipelinePostBodySchema = z.object({
  status: z.enum(PIPELINE_STATUSES),
  script: z.unknown().optional(),
  error: z.unknown().optional(),
  reason: z.unknown().optional(),
  uploadId: z.unknown().optional(),
  thumbnailUploadId: z.unknown().optional(),
  publishAt: z.unknown().optional(),
  publishNow: z.unknown().optional(),
});

function parseUpdatePipelinePostBody(body: unknown): { ok: true; value: z.infer<typeof updatePipelinePostBodySchema> } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, error: 'Body must be a JSON object.' };
  }
  const parsed = updatePipelinePostBodySchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, error: 'status is not a pipeline status.' };
  }
  return { ok: true, value: parsed.data };
}

function decodePostId(raw: string): string | null {
  try {
    const decoded = decodeURIComponent(raw);
    return isUuid(decoded) ? decoded : null;
  } catch (error) {
    logger.warn('[pipeline] post id was not decodable', { cause: serializeCause(error) });
    return null;
  }
}

async function patchHandler(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.pipelineWrite, auth.userId);
  if (limited) return limited;
  const { id } = await context.params;
  const postId = decodePostId(id);
  if (postId === null) return NextResponse.json({ success: false, error: 'Invalid post id.' }, { status: 400 });
  let body: unknown;
  try {
    body = await request.json();
  } catch (error) {
    logger.warn('[pipeline] update body was not JSON', { cause: serializeCause(error) });
    return NextResponse.json({ success: false, error: 'Body must be valid JSON.' }, { status: 400 });
  }
  const parsedBody = parseUpdatePipelinePostBody(body);
  if (!parsedBody.ok) {
    return NextResponse.json({ success: false, error: parsedBody.error }, { status: 400 });
  }
  const input = parsedBody.value;
  const supabase = createSupabaseServiceClient();
  const caller = await pipelineCaller(supabase, auth);
  if (!caller.ok) return pipelineFailureResponse(caller.failure);
  const updated = await updatePipelinePost(supabase, caller.value, postId, {
    status: input.status,
    script: input.script,
    error: input.error,
    reason: input.reason,
    uploadId: input.uploadId,
    thumbnailUploadId: input.thumbnailUploadId,
    publishAt: input.publishAt,
    publishNow: input.publishNow,
  });
  if (!updated.ok) return pipelineFailureResponse(updated.failure);
  return NextResponse.json({ success: true, post: updated.value });
}

export const PATCH = withApiErrorReporting('PATCH /api/pipeline/posts/[id]', patchHandler, { getUserId: resolveReportingUserId });
