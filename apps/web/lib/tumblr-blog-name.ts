const TUMBLR_BLOG_NAME_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function normalizeTumblrBlogName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const stripped = value.trim().replace(/^https?:\/\//i, '').replace(/\.tumblr\.com\/?$/i, '');
  if (stripped === '' || !TUMBLR_BLOG_NAME_LABEL.test(stripped)) return null;
  return stripped.toLowerCase();
}
