import { RATE_LIMITS } from '@/lib/rate-limit';
import { ERROR_CODES } from '@/lib/error-codes';
import { readBloggerPendingBlogs } from '@/lib/blogger-pending';
import { createBlogSelectionBlogsGet } from '@/lib/blog-selection-blogs-route';

export const GET = createBlogSelectionBlogsGet({
  route: 'GET /api/blogger-connect/blogs',
  rateLimit: RATE_LIMITS.bloggerBlogs,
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
