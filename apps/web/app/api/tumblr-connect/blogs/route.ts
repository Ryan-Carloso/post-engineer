import { RATE_LIMITS } from '@/lib/rate-limit';
import { ERROR_CODES } from '@/lib/error-codes';
import { readTumblrPendingBlogs } from '@/lib/tumblr-pending';
import { withApiErrorReporting, resolveReportingUserId } from '@/lib/api-error-reporting';
import { createBlogSelectionBlogsHandler } from '@/lib/blog-selection-blogs-route';

const ROUTE = 'GET /api/tumblr-connect/blogs';

const getHandler = createBlogSelectionBlogsHandler({
  route: ROUTE,
  expiredCode: ERROR_CODES.TUMBLR_BLOG_SELECTION_EXPIRED,
  logTag: '[tumblr-connect/blogs] failed',
  readBlogs: readTumblrPendingBlogs,
  mapBlog: (blog) => ({
    blogIdentifier: blog.identifier,
    blogName: blog.name,
    blogTitle: blog.title,
    blogUrl: blog.url,
    profilePictureUrl: blog.avatarUrl,
  }),
}, RATE_LIMITS.tumblrBlogs);

export const GET = withApiErrorReporting(ROUTE, getHandler, { getUserId: resolveReportingUserId });
