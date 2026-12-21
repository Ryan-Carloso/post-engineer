import { NextRequest } from 'next/server';
import { applyRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { requireSupabaseSession } from '@/lib/request-auth';
import { ERROR_CODES } from '@/lib/error-codes';
import { readBloggerPendingBlogs } from '@/lib/blogger-pending';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { createBlogSelectionBlogsHandler } from '@/lib/blog-selection-blogs-route';

const ROUTE = 'GET /api/blogger-connect/blogs';

const blogsHandler = createBlogSelectionBlogsHandler({
  route: ROUTE,
  expiredCode: ERROR_CODES.BLOGGER_BLOG_SELECTION_EXPIRED,
  logTag: '[blogger-connect/blogs] failed',
  readBlogs: readBloggerPendingBlogs,
  mapBlog: (blog) => ({
    blogId: blog.id,
    blogName: blog.name,
    blogUrl: blog.url,
    customDomain: blog.customDomain,
    profilePictureUrl: blog.avatarUrl,
  }),
});

async function getHandler(request: NextRequest) {
  const limited = await applyRateLimit(request, RATE_LIMITS.bloggerBlogs);
  if (limited) return limited;
  const { auth, error: authError } = await requireSupabaseSession(request);
  if (authError || !auth) return authError;
  return blogsHandler(request, auth.userId);
}

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
