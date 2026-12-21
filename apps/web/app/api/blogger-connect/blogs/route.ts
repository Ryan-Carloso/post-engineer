import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-error';
import { requireSupabaseSession } from '@/lib/request-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { ERROR_CODES, errorMessage } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { readBloggerPendingBlogs } from '@/lib/blogger-pending';

const ROUTE = 'GET /api/blogger-connect/blogs';

async function getHandler(request: NextRequest) {
  const limited = await applyRateLimit(request, RATE_LIMITS.bloggerBlogs);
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
    const blogs = await readBloggerPendingBlogs(createSupabaseServiceClient(), state, auth.userId);
    if (blogs === null) {
      return apiErrorResponse(410, errorMessage(ERROR_CODES.BLOGGER_BLOG_SELECTION_EXPIRED), {
        route: ROUTE,
        code: ERROR_CODES.BLOGGER_BLOG_SELECTION_EXPIRED,
      });
    }
    return NextResponse.json({
      success: true,
      blogs: blogs.map((blog) => ({
        blogId: blog.id,
        blogName: blog.name,
        blogUrl: blog.url,
        customDomain: blog.customDomain,
        profilePictureUrl: blog.avatarUrl,
      })),
    });
  } catch (error) {
    logger.error('[blogger-connect/blogs] failed', error);
    return apiErrorResponse(500, errorMessage(ERROR_CODES.INTERNAL_ERROR), {
      route: ROUTE,
      code: ERROR_CODES.INTERNAL_ERROR,
    });
  }
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
