import { NextResponse } from 'next/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, CALLER_RATE_LIMITS, profileForCaller } from '@/lib/rate-limit';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { isUuid } from '@/lib/schedule-slot-id';
import { personaScopeOf } from '@/lib/post-detail';
import { personaRouteSession, personaValidationError } from '@/lib/persona-route-auth';
import { readJsonObject } from '@/lib/persona-memory-body';
import { firstIssue } from '@/lib/contracts/persona-memory';
import { SetThumbnailTagsBodySchema, THUMBNAIL_TAGS_YOUTUBE_ONLY } from '@/lib/contracts/thumbnail-tags';
import {
  loadPostThumbnailTags,
  loadTaggablePost,
  savePostThumbnailTags,
  thumbnailTagSourceFor,
  type SaveThumbnailTagsOutcome,
} from '@/lib/post-thumbnail-tags';

const ROUTE = 'PUT /api/posts/[id]/thumbnail-tags';

type TagOutcome = SaveThumbnailTagsOutcome | { kind: 'not_youtube' };

function postNotFound(): NextResponse {
  return apiErrorResponse(404, errorMessage(ERROR_CODES.POST_NOT_FOUND), {
    route: ROUTE,
    code: ERROR_CODES.POST_NOT_FOUND,
    field: 'id',
  });
}

async function putHandler(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const auth = await personaRouteSession(request, ROUTE);
  if (auth instanceof NextResponse) return auth;
  const limited = await applyRateLimit(request, profileForCaller(auth, CALLER_RATE_LIMITS.thumbnailTags), auth.userId);
  if (limited) return limited;
  const { id } = await context.params;
  if (!isUuid(id)) return personaValidationError(ROUTE, 'id must be a UUID.', 'id');
  const raw = await readJsonObject(request, ROUTE);
  if (raw instanceof NextResponse) return raw;
  const parsed = SetThumbnailTagsBodySchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = ['body', ...(issue === undefined ? [] : issue.path.map(String))].join('.');
    return personaValidationError(ROUTE, firstIssue(parsed.error, 'body'), field);
  }

  const supabase = createSupabaseServiceClient();
  let saved: TagOutcome;
  try {
    const taggable = await loadTaggablePost(supabase, auth.userId, id, personaScopeOf(auth));
    saved = taggable === 'ok'
      ? await savePostThumbnailTags(supabase, auth.userId, id, parsed.data.tags, thumbnailTagSourceFor(auth))
      : { kind: taggable };
  } catch (error) {
    return apiErrorResponse(500, 'Failed to save the thumbnail tags.', { route: ROUTE, code: ERROR_CODES.INTERNAL_ERROR, cause: error });
  }
  if (saved.kind === 'not_youtube') return personaValidationError(ROUTE, `${THUMBNAIL_TAGS_YOUTUBE_ONLY}.`, 'id');
  if (saved.kind === 'not_found') return postNotFound();
  if (saved.kind === 'owner_set') {
    const current = await loadPostThumbnailTags(supabase, [id]).catch(() => new Map());
    return apiErrorResponse(409, errorMessage(ERROR_CODES.THUMBNAIL_TAGS_OWNER_SET), {
      route: ROUTE,
      code: ERROR_CODES.THUMBNAIL_TAGS_OWNER_SET,
      field: 'tags',
      extra: { thumbnailTags: current.get(id) ?? null },
    });
  }
  return NextResponse.json({ success: true, thumbnailTags: saved.thumbnailTags });
}

export const PUT = withApiErrorReporting(ROUTE, putHandler, { getUserId: resolveReportingUserId });
