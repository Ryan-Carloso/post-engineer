import { BloggerError } from '@/lib/errors';
import type { SocialTokenPayload } from '@/lib/social-accounts';
import {
  BLOGGER_API_ORIGIN,
  BLOGGER_TOKEN_ORIGIN,
  bloggerJson,
  fixedBloggerUrl,
  parseTokenResponse,
  recordOf,
  requireBloggerEnv,
  stringOf,
  tokenRequestInit,
  type BloggerToken,
} from '@/lib/blogger-http';

export type { BloggerToken } from '@/lib/blogger-http';

export const BLOGGER_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const BLOGGER_TOKEN_URL = `${BLOGGER_TOKEN_ORIGIN}/token`;
export const BLOGGER_SCOPE = 'https://www.googleapis.com/auth/blogger';
const BLOGGER_SCOPES = [BLOGGER_SCOPE] as const;
const BLOGGER_BLOGS_MAX_RESULTS = 100;
const BLOGGER_BLOGS_MAX_PAGES = 100;

export interface BloggerBlog {
  id: string;
  name: string;
  url: string;
  customDomain: string | null;
  avatarUrl: string | null;
}

export interface CreateBloggerPostInput {
  blogId: string;
  accessToken: string;
  title: string;
  content: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface BloggerCreatedPost {
  id: string;
  url: string;
  selfLink: string | null;
}

function authHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
  };
}

function httpsUrlOf(value: unknown): string | null {
  const url = stringOf(value);
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function blogUrlOf(value: unknown): string | null {
  const url = stringOf(value);
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    parsed.protocol = 'https:';
    return parsed.toString();
  } catch {
    return null;
  }
}

function avatarUrlOf(blog: Record<string, unknown>): string | null {
  const image = recordOf(blog.image);
  if (image !== null) {
    const url = httpsUrlOf(image.url);
    if (url !== null) return url;
  }
  for (const key of ['avatarUrl', 'iconUrl', 'faviconUrl']) {
    const url = httpsUrlOf(blog[key]);
    if (url !== null) return url;
  }
  if (typeof blog.icon === 'string') return httpsUrlOf(blog.icon);
  return null;
}

function normalizeBlog(value: unknown): BloggerBlog | null {
  const blog = recordOf(value);
  if (blog === null) return null;
  const id = stringOf(blog.id);
  const name = stringOf(blog.name);
  if (id === null || name === null) return null;
  const url = blogUrlOf(blog.url);
  if (url === null) return null;
  const customDomain = stringOf(blog.customDomain);
  return {
    id,
    name: name.trim(),
    url,
    customDomain: customDomain === null ? null : customDomain.trim(),
    avatarUrl: avatarUrlOf(blog),
  };
}

export function buildBloggerAuthorizationUrl(
  state: string,
  redirectUri?: string,
): string {
  const clientId = requireBloggerEnv('BLOGGER_CLIENT_ID');
  const url = new URL(BLOGGER_AUTHORIZE_URL);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', BLOGGER_SCOPES.join(' '));
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('state', state);
  if (redirectUri !== undefined && redirectUri !== '') {
    url.searchParams.set('redirect_uri', redirectUri);
  }
  return url.toString();
}

export async function exchangeBloggerCode(
  code: string,
  redirectUri?: string,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<BloggerToken> {
  const clientId = requireBloggerEnv('BLOGGER_CLIENT_ID');
  const clientSecret = requireBloggerEnv('BLOGGER_CLIENT_SECRET');
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    client_secret: clientSecret,
    code,
  });
  if (redirectUri !== undefined && redirectUri !== '') form.set('redirect_uri', redirectUri);
  const body = await bloggerJson(
    fixedBloggerUrl(BLOGGER_TOKEN_ORIGIN, '/token'),
    tokenRequestInit(form, options?.signal),
    options?.fetchImpl ?? fetch,
    [clientSecret, code],
    { stage: 'token', allowedOrigin: BLOGGER_TOKEN_ORIGIN },
  );
  return parseTokenResponse(body, 'authorization', {
    requireRefreshToken: true,
    requiredScope: BLOGGER_SCOPE,
  });
}

export async function refreshBloggerToken(
  refreshToken: string,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<BloggerToken> {
  const clientId = requireBloggerEnv('BLOGGER_CLIENT_ID');
  const clientSecret = requireBloggerEnv('BLOGGER_CLIENT_SECRET');
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId,
    client_secret: clientSecret,
  });
  const body = await bloggerJson(
    fixedBloggerUrl(BLOGGER_TOKEN_ORIGIN, '/token'),
    tokenRequestInit(form, options?.signal),
    options?.fetchImpl ?? fetch,
    [clientSecret, refreshToken],
    { stage: 'token', allowedOrigin: BLOGGER_TOKEN_ORIGIN },
  );
  return parseTokenResponse(body, 'refresh');
}

export async function refreshBloggerTokenFromPayload(
  tokens: SocialTokenPayload,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<{ accessToken: string; refreshToken?: string; expiresInSeconds: number }> {
  const refreshToken = typeof tokens.refresh_token === 'string' ? tokens.refresh_token : '';
  if (refreshToken === '') {
    throw new BloggerError('invalid_grant', 'Blogger refresh token is missing. Reconnect the blog.', 401);
  }
  const refreshed = await refreshBloggerToken(refreshToken, options);
  return {
    accessToken: refreshed.accessToken,
    ...(refreshed.refreshToken === undefined ? {} : { refreshToken: refreshed.refreshToken }),
    expiresInSeconds: refreshed.expiresInSeconds,
  };
}

function collectBlogPage(
  body: Record<string, unknown>,
  blogs: BloggerBlog[],
  seenIds: Set<string>,
): void {
  const items = body.items;
  if (items !== undefined && !Array.isArray(items)) {
    throw new BloggerError('api_error', 'Blogger returned an invalid blog list.', 502);
  }
  if (!Array.isArray(items)) return;
  for (const item of items) {
    const blog = normalizeBlog(item);
    if (blog === null) {
      throw new BloggerError('api_error', 'Blogger returned a blog without a valid id, name or URL.', 502);
    }
    if (!seenIds.has(blog.id)) {
      seenIds.add(blog.id);
      blogs.push(blog);
    }
  }
}

export async function fetchBloggerUserBlogs(
  accessToken: string,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<BloggerBlog[]> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const blogs: BloggerBlog[] = [];
  const seenIds = new Set<string>();
  let pageToken: string | null = null;
  for (let page = 0; page < BLOGGER_BLOGS_MAX_PAGES; page += 1) {
    const url = new URL(fixedBloggerUrl(BLOGGER_API_ORIGIN, '/blogger/v3/users/self/blogs'));
    url.searchParams.set('maxResults', String(BLOGGER_BLOGS_MAX_RESULTS));
    if (pageToken !== null) url.searchParams.set('pageToken', pageToken);
    const body = await bloggerJson(
      url.toString(),
      { method: 'GET', headers: authHeaders(accessToken), signal: options?.signal },
      fetchImpl,
      [accessToken],
      { stage: 'connect', allowedOrigin: BLOGGER_API_ORIGIN },
    );
    collectBlogPage(body, blogs, seenIds);
    const next = stringOf(body.nextPageToken);
    if (next === null) {
      if (blogs.length === 0) {
        throw new BloggerError(
          'no_blogs',
          'This Google account has no Blogger blogs. Create a blog at blogger.com first, then connect again.',
          404,
        );
      }
      return blogs;
    }
    pageToken = next;
  }
  throw new BloggerError('api_error', 'Blogger blog listing did not finish paginating.', 502);
}

export async function fetchBloggerBlogInfo(
  blogId: string,
  accessToken: string,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<BloggerBlog> {
  const id = blogId.trim();
  if (id === '') {
    throw new BloggerError('not_found', 'Blogger blog id is required.', 400);
  }
  const encoded = encodeURIComponent(id);
  const body = await bloggerJson(
    fixedBloggerUrl(BLOGGER_API_ORIGIN, `/blogger/v3/blogs/${encoded}`),
    { method: 'GET', headers: authHeaders(accessToken), signal: options?.signal },
    options?.fetchImpl ?? fetch,
    [accessToken],
    { stage: 'connect', allowedOrigin: BLOGGER_API_ORIGIN },
  );
  const blog = normalizeBlog(body);
  if (blog === null || blog.id !== id) {
    throw new BloggerError('api_error', 'Blogger did not return the selected blog.', 502);
  }
  return blog;
}

export async function fetchBloggerPost(
  blogId: string,
  postId: string,
  accessToken: string,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<Record<string, unknown>> {
  const url = new URL(fixedBloggerUrl(
    BLOGGER_API_ORIGIN,
    `/blogger/v3/blogs/${encodeURIComponent(blogId)}/posts/${encodeURIComponent(postId)}`,
  ));
  url.searchParams.set('fetchBody', 'false');
  return bloggerJson(
    url.toString(),
    { method: 'GET', headers: authHeaders(accessToken), signal: options?.signal },
    options?.fetchImpl ?? fetch,
    [accessToken],
    { stage: 'profile', allowedOrigin: BLOGGER_API_ORIGIN },
  );
}

export async function fetchBloggerAvatarUrl(
  accessToken: string,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<string | null> {
  const body = await bloggerJson(
    fixedBloggerUrl(BLOGGER_API_ORIGIN, '/blogger/v3/users/self'),
    { method: 'GET', headers: authHeaders(accessToken), signal: options?.signal },
    options?.fetchImpl ?? fetch,
    [accessToken],
    { stage: 'connect', allowedOrigin: BLOGGER_API_ORIGIN },
  );
  const image = recordOf(body.image);
  if (image === null) return null;
  return httpsUrlOf(image.url);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildBloggerPostContent(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (normalized === '') return '';
  const paragraphs = normalized
    .split(/\n[ \t]*\n+/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== '');
  return paragraphs
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br />')}</p>`)
    .join('\n');
}

export function assertBloggerTitle(title: string): string {
  const trimmed = title.trim();
  if (trimmed === '') {
    throw new BloggerError('content_rejected', 'Blogger post title is required.', 400);
  }
  return trimmed;
}

export function buildBloggerPostPayload(title: string, content: string): { title: string; content: string } {
  return {
    title: assertBloggerTitle(title),
    content: buildBloggerPostContent(content),
  };
}

export async function createBloggerPost(input: CreateBloggerPostInput): Promise<BloggerCreatedPost> {
  const blogId = input.blogId.trim();
  if (blogId === '') {
    throw new BloggerError('unauthorized', 'Blogger blog id is missing. Reconnect the blog.', 401);
  }
  const payload = buildBloggerPostPayload(input.title, input.content);
  const url = fixedBloggerUrl(
    BLOGGER_API_ORIGIN,
    `/blogger/v3/blogs/${encodeURIComponent(blogId)}/posts`,
  );
  const body = await bloggerJson(
    url,
    {
      method: 'POST',
      headers: { ...authHeaders(input.accessToken), 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: input.signal,
    },
    input.fetchImpl ?? fetch,
    [input.accessToken],
    { stage: 'publish', allowedOrigin: BLOGGER_API_ORIGIN, postCreation: true },
  );
  const id = stringOf(body.id);
  if (id === null) {
    throw new BloggerError(
      'publish_unknown',
      'Blogger created the post but returned no post id. Check the blog before retrying.',
      502,
    );
  }
  const postUrl = httpsUrlOf(body.url);
  if (postUrl === null) {
    throw new BloggerError(
      'publish_unknown',
      'Blogger created the post but returned no public URL. Check the blog before retrying.',
      502,
    );
  }
  return { id, url: postUrl, selfLink: httpsUrlOf(body.selfLink) };
}
