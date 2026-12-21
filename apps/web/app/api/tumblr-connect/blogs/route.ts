import { RATE_LIMITS } from '@/lib/rate-limit';
import { ERROR_CODES } from '@/lib/error-codes';
import { readTumblrPendingBlogs } from '@/lib/tumblr-pending';
import { createBlogSelectionBlogsGet } from '@/lib/blog-selection-blogs-route';

export const GET = createBlogSelectionBlogsGet({
  route: 'GET /api/tumblr-connect/blogs',
  rateLimit: RATE_LIMITS.tumblrBlogs,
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
});
