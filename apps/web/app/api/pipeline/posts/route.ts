import { NextResponse } from 'next/server';
import { serializeCause } from '@/lib/api-error';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { attachCreationTotal } from '@/lib/creation-totals';
import { logger } from '@/lib/logger';
import { pipelineCaller } from '@/lib/pipeline-caller';
import { isPersonaUuid } from '@/lib/pipeline-permissions';
import { pipelineFailureResponse } from '@/lib/pipeline-http';
import { createPipelinePost, listPipelinePosts } from '@/lib/pipeline-posts';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { z } from 'zod';

const createPipelinePostBodySchema = z.object({
  personaId: z.uuid(),
  title: z.string(),
  description: z.string().refine((description) => description.trim() !== ''),
  pinterestBoardId: z.string().nullable().optional(),
});

function parseCreatePipelinePostBody(body: unknown): { ok: true; body: z.infer<typeof createPipelinePostBodySchema> } | { ok: false; error: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, error: 'Body must be a JSON object.' };
  }
  const parsed = createPipelinePostBodySchema.safeParse(body);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    if (field === 'title') return { ok: false, error: 'title is required.' };
    if (field === 'description') return { ok: false, error: 'description is required.' };
    if (field === 'pinterestBoardId') return { ok: false, error: 'pinterestBoardId must be text.' };
    return { ok: false, error: 'personaId must be a persona id.' };
  }
  return { ok: true, body: parsed.data };
}

async function getHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.pipelineList, auth.userId);
  if (limited) return limited;
  const supabase = createSupabaseServiceClient();
  const caller = await pipelineCaller(supabase, auth);
  if (!caller.ok) return pipelineFailureResponse(caller.failure);
  const url = new URL(request.url);
  const personaId = url.searchParams.get('personaId');
  const provider = url.searchParams.get('provider');
  if (personaId !== null && !isPersonaUuid(personaId)) {
    return NextResponse.json({ success: false, error: 'personaId must be a persona id.' }, { status: 400 });
  }
  const listed = await listPipelinePosts(supabase, caller.value, {
    personaId: personaId ?? undefined,
    provider: provider ?? undefined,
  });
  if (!listed.ok) return pipelineFailureResponse(listed.failure);
  return NextResponse.json({ success: true, posts: listed.value.posts, truncated: listed.value.truncated });
}

async function postHandler(request: Request): Promise<NextResponse> {
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  const limited = await applyRateLimit(request, RATE_LIMITS.pipelineWrite, auth.userId);
  if (limited) return limited;
  let body: unknown;
  try {
    body = await request.json();
  } catch (error) {
    logger.warn('[pipeline] create body was not JSON', { cause: serializeCause(error) });
    return NextResponse.json({ success: false, error: 'Body must be valid JSON.' }, { status: 400 });
  }
  const parsedBody = parseCreatePipelinePostBody(body);
  if (!parsedBody.ok) {
    return NextResponse.json({ success: false, error: parsedBody.error }, { status: 400 });
  }
  const input = parsedBody.body;
  const supabase = createSupabaseServiceClient();
  const caller = await pipelineCaller(supabase, auth);
  if (!caller.ok) return pipelineFailureResponse(caller.failure);
  const created = await createPipelinePost(supabase, caller.value, {
    personaId: input.personaId,
    title: input.title,
    description: input.description,
    pinterestBoardId: input.pinterestBoardId ?? null,
  });
  if (!created.ok) return pipelineFailureResponse(created.failure);
  const response = NextResponse.json({ success: true, post: created.value }, { status: 201 });
  await attachCreationTotal(response, supabase, 'scheduled_posts', 'posts_total', caller.value.userId, 1);
  return response;
}

export const GET = withApiErrorReporting('GET /api/pipeline/posts', getHandler, { getUserId: resolveReportingUserId });
export const POST = withApiErrorReporting('POST /api/pipeline/posts', postHandler, { getUserId: resolveReportingUserId });
