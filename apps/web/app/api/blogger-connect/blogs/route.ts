import { RATE_LIMITS } from '@/lib/rate-limit';
import { ERROR_CODES } from '@/lib/error-codes';
import { readBloggerPendingBlogs } from '@/lib/blogger-pending';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { createBlogSelectionBlogsHandler } from '@/lib/blog-selection-blogs-route';

const ROUTE = 'GET /api/blogger-connect/blogs';

const getHandler = createBlogSelectionBlogsHandler({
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
}, RATE_LIMITS.bloggerBlogs);

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
