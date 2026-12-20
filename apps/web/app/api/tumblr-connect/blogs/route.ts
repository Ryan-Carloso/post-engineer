import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { readTumblrPendingBlogs } from '@/lib/tumblr-pending';

const ROUTE = 'GET /api/tumblr-connect/blogs';

async function getHandler(request: NextRequest) {
  const limited = await applyRateLimit(request, RATE_LIMITS.tumblrBlogs);
  if (limited) return limited;

  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;

  const state = new URL(request.url).searchParams.get('state');
  if (state === null || state.trim() === '') {
    return apiErrorResponse(400, errorMessage(ERROR_CODES.VALIDATION_FAILED), {
      route: ROUTE,
      code: ERROR_CODES.VALIDATION_FAILED,
      field: 'state',
    });
  }

  try {
    const blogs = await readTumblrPendingBlogs(createSupabaseServiceClient(), state, auth.userId);
    if (blogs === null) {
      return apiErrorResponse(410, errorMessage(ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED), {
        route: ROUTE,
        code: ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED,
      });
    }
    return NextResponse.json({
      success: true,
      blogs: blogs.map((blog) => ({
        blogIdentifier: blog.identifier,
        blogName: blog.name,
        blogTitle: blog.title,
        blogUrl: blog.url,
        profilePictureUrl: blog.avatarUrl,
      })),
    });
  } catch (error) {
    logger.error('[tumblr-connect/blogs] failed', error);
    return apiErrorResponse(500, errorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
