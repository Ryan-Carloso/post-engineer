import { TumblrError } from '@/lib/errors';
import type { SocialTokenPayload } from '@/lib/social-accounts';
import { normalizeTumblrBlogName } from '@/lib/tumblr-blog-name';
import {
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_VIDEO_UPLOAD_BYTES,
} from '@/lib/contracts/upload-types';
import {
  fixedApiUrl,
  parseTokenResponse,
  recordOf,
  requireTumblrEnv,
  stringOf,
  tokenRequestInit,
  tumblrJson,
  type TumblrToken,
} from '@/lib/tumblr-http';

export type { TumblrToken } from '@/lib/tumblr-http';

export const TUMBLR_AUTHORIZE_URL = 'https://www.tumblr.com/oauth2/authorize';
export const TUMBLR_TOKEN_URL = 'https://api.tumblr.com/v2/oauth2/token';
export const TUMBLR_SCOPES = ['basic', 'write', 'offline_access'] as const;
const TUMBLR_REQUIRED_SCOPES = ['write', 'offline_access'] as const;
export const TUMBLR_TEXT_MAX_CHARS = 4096;
const TUMBLR_MEDIA_MAX_BYTES = {
  image: MAX_IMAGE_UPLOAD_BYTES,
  video: MAX_VIDEO_UPLOAD_BYTES,
} as const;

export interface TumblrBlog {
  identifier: string;
  uuid: string | undefined;
  name: string;
  title: string | null;
  url: string | null;
  avatarUrl: string | null;
}

export interface TumblrPostMedia {
  bytes: Uint8Array | Blob;
  contentType: string;
  filename?: string;
}

export interface CreateTumblrPostInput {
  blogIdentifier: string;
  blogName: string;
  accessToken: string;
  text: string;
  media?: TumblrPostMedia | null;
  mediaItems?: TumblrPostMedia[];
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface TumblrCreatedPost {
  id: string;
  url: string;
}

function tumblrMediaKind(contentType: string): 'image' | 'video' | null {
  if (contentType === 'image/jpeg' || contentType === 'image/png') return 'image';
  if (contentType === 'video/mp4' || contentType === 'video/quicktime') return 'video';
  return null;
}

export function assertTumblrMediaAllowed(contentType: string, sizeBytes?: number): 'image' | 'video' {
  const kind = tumblrMediaKind(contentType);
  if (kind === null) {
    throw new TumblrError(
      'content_rejected',
      'Tumblr media must be a JPEG/PNG image or an MP4/MOV video.',
      400,
    );
  }
  if (sizeBytes !== undefined && sizeBytes > TUMBLR_MEDIA_MAX_BYTES[kind]) {
    const limitMb = TUMBLR_MEDIA_MAX_BYTES[kind] / (1024 * 1024);
    throw new TumblrError(
      'content_rejected',
      `Tumblr ${kind} is too large. Maximum is ${limitMb} MB.`,
      400,
    );
  }
  return kind;
}

export function assertTumblrTextAllowed(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length > TUMBLR_TEXT_MAX_CHARS) {
    throw new TumblrError(
      'content_rejected',
      `Tumblr text exceeds the ${TUMBLR_TEXT_MAX_CHARS}-character limit.`,
      400,
    );
  }
  return trimmed;
}

export function buildTumblrAuthorizationUrl(
  state: string,
  redirectUri?: string,
): string {
  const clientId = requireTumblrEnv('TUMBLR_CLIENT_ID');
  const url = new URL(TUMBLR_AUTHORIZE_URL);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', TUMBLR_SCOPES.join(' '));
  url.searchParams.set('state', state);
  if (redirectUri !== undefined && redirectUri !== '') {
    url.searchParams.set('redirect_uri', redirectUri);
  }
  return url.toString();
}

export async function exchangeTumblrCode(
  code: string,
  redirectUri?: string,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<TumblrToken> {
  const clientId = requireTumblrEnv('TUMBLR_CLIENT_ID');
  const clientSecret = requireTumblrEnv('TUMBLR_CLIENT_SECRET');
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    client_secret: clientSecret,
    code,
  });
  if (redirectUri !== undefined && redirectUri !== '') form.set('redirect_uri', redirectUri);
  const body = await tumblrJson(
    TUMBLR_TOKEN_URL,
    tokenRequestInit(form, options?.signal),
    options?.fetchImpl ?? fetch,
    [clientSecret, code],
    { stage: 'token' },
  );
  return parseTokenResponse(body, 'authorization', {
    requireRefreshToken: true,
    requireScopes: TUMBLR_REQUIRED_SCOPES,
  });
}

export async function refreshTumblrToken(
  refreshToken: string,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<TumblrToken> {
  const clientId = requireTumblrEnv('TUMBLR_CLIENT_ID');
  const clientSecret = requireTumblrEnv('TUMBLR_CLIENT_SECRET');
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
  });
  const body = await tumblrJson(
    TUMBLR_TOKEN_URL,
    tokenRequestInit(form, options?.signal),
    options?.fetchImpl ?? fetch,
    [clientSecret, refreshToken],
    { stage: 'token' },
  );
  return parseTokenResponse(body, 'refresh');
}

export async function refreshTumblrTokenFromPayload(
  tokens: SocialTokenPayload,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<{ accessToken: string; refreshToken?: string; expiresInSeconds: number }> {
  const refreshToken = typeof tokens.refresh_token === 'string' ? tokens.refresh_token : '';
  if (refreshToken === '') {
    throw new TumblrError('invalid_grant', 'Tumblr refresh token is missing. Reconnect the blog.', 401);
  }
  const refreshed = await refreshTumblrToken(refreshToken, options);
  return {
    accessToken: refreshed.accessToken,
    ...(refreshed.refreshToken === undefined ? {} : { refreshToken: refreshed.refreshToken }),
    expiresInSeconds: refreshed.expiresInSeconds,
  };
}

function avatarUrlOf(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return null;
  for (const entry of value) {
    const record = recordOf(entry);
    const url = record === null ? null : stringOf(record.url);
    if (url !== null) return url;
  }
  return null;
}

export { normalizeTumblrBlogName };

function normalizeBlog(value: unknown): TumblrBlog | null {
  const blog = recordOf(value);
  if (blog === null) return null;
  const name = normalizeTumblrBlogName(blog.name);
  if (name === null) return null;
  const uuid = stringOf(blog.uuid) ?? undefined;
  return {
    identifier: uuid ?? name,
    uuid,
    name,
    title: stringOf(blog.title),
    url: stringOf(blog.url),
    avatarUrl: avatarUrlOf(blog.avatar),
  };
}

function authHeaders(accessToken: string): Record<string, string> {
  return {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
  };
}

export async function fetchTumblrUserBlogs(
  accessToken: string,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<TumblrBlog[]> {
  const body = await tumblrJson(
    fixedApiUrl('/v2/user/info'),
    { method: 'GET', headers: authHeaders(accessToken), signal: options?.signal },
    options?.fetchImpl ?? fetch,
    [accessToken],
    { stage: 'connect' },
  );
  const response = recordOf(body.response);
  const user = response === null ? null : recordOf(response.user);
  const blogs = user === null ? null : user.blogs;
  if (!Array.isArray(blogs)) {
    throw new TumblrError('api_error', 'Tumblr did not return any blogs for this account.', 502);
  }
  const normalized = blogs.map(normalizeBlog).filter((blog): blog is TumblrBlog => blog !== null);
  if (normalized.length === 0) {
    throw new TumblrError('api_error', 'Tumblr did not return any blogs for this account.', 502);
  }
  return normalized;
}

export async function fetchTumblrBlogInfo(
  blogIdentifier: string,
  accessToken: string,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<TumblrBlog> {
  const encoded = encodeURIComponent(blogIdentifier);
  const body = await tumblrJson(
    fixedApiUrl(`/v2/blog/${encoded}/info`),
    { method: 'GET', headers: authHeaders(accessToken), signal: options?.signal },
    options?.fetchImpl ?? fetch,
    [accessToken],
    { stage: 'connect' },
  );
  const response = recordOf(body.response);
  const blog = normalizeBlog(response === null ? null : response.blog);
  if (blog === null) {
    throw new TumblrError('api_error', 'Tumblr did not return the selected blog.', 502);
  }
  return blog;
}

export function buildTumblrNpfContent(
  text: string,
  mediaContentType?: string | string[] | null,
): Record<string, unknown>[] {
  const blocks: Record<string, unknown>[] = [];
  const trimmed = assertTumblrTextAllowed(text);
  const contentTypes = (Array.isArray(mediaContentType) ? mediaContentType : [mediaContentType])
    .filter((value): value is string => value !== undefined && value !== null && value !== '');
  const [firstType] = contentTypes;
  if (firstType !== undefined) {
    const kind = assertTumblrMediaAllowed(firstType);
    if (kind === 'video') {
      if (contentTypes.length > 1) {
        throw new TumblrError('content_rejected', 'Tumblr carousel posts accept images only.', 400);
      }
      blocks.push({ type: kind, media: { type: firstType, identifier: 'media-1' } });
    } else {
      const media = contentTypes.map((type, index) => {
        if (assertTumblrMediaAllowed(type) !== 'image') {
          throw new TumblrError('content_rejected', 'Tumblr carousel posts accept images only.', 400);
        }
        return { type, identifier: `media-${index + 1}` };
      });
      blocks.push({ type: kind, media });
    }
  }
  if (trimmed !== '') blocks.push({ type: 'text', text: trimmed });
  return blocks;
}

export function buildTumblrNpfPayload(text: string, mediaContentType?: string | string[] | null): Record<string, unknown> {
  return {
    content: buildTumblrNpfContent(text, mediaContentType),
    state: 'published',
  };
}

function tumblrMediaBlob(media: TumblrPostMedia): Blob {
  if (media.bytes instanceof Blob) return media.bytes;
  const copy = new Uint8Array(media.bytes.byteLength);
  copy.set(media.bytes);
  return new Blob([copy], { type: media.contentType });
}

export function buildTumblrMultipart(
  text: string,
  media: TumblrPostMedia | TumblrPostMedia[],
): FormData {
  const items = Array.isArray(media) ? media : [media];
  const [first] = items;
  if (first === undefined) {
    throw new TumblrError('content_rejected', 'Tumblr media is missing.', 400);
  }
  const kind = assertTumblrMediaAllowed(first.contentType);
  for (const item of items) {
    const itemKind = assertTumblrMediaAllowed(item.contentType);
    if (items.length > 1 && itemKind !== 'image') {
      throw new TumblrError('content_rejected', 'Tumblr carousel posts accept images only.', 400);
    }
    const size = item.bytes instanceof Blob ? item.bytes.size : item.bytes.byteLength;
    if (size > TUMBLR_MEDIA_MAX_BYTES[itemKind]) {
      assertTumblrMediaAllowed(item.contentType, size);
    }
  }
  const payload = buildTumblrNpfPayload(text, items.map((item) => item.contentType));
  const content = payload.content as Array<Record<string, unknown>>;
  const mediaBlock = content.find((block) => block.type === kind);
  const mediaValue = mediaBlock === undefined ? null : mediaBlock.media;
  const entries = (Array.isArray(mediaValue) ? mediaValue : [mediaValue])
    .map((entry) => recordOf(entry))
    .map((entry) => (entry === null ? null : stringOf(entry.identifier)));
  const form = new FormData();
  form.append('json', JSON.stringify(payload));
  items.forEach((item, index) => {
    const identifier = entries[index];
    if (identifier === null || identifier === undefined) {
      throw new TumblrError('content_rejected', 'Tumblr media identifier is missing.', 400);
    }
    const filename = item.filename ?? (kind === 'image' ? 'image.jpg' : 'video.mp4');
    form.append(identifier, tumblrMediaBlob(item), filename);
  });
  return form;
}

export function tumblrPostUrl(blogName: string | null | undefined, postId: string): string | null {
  const cleanName = normalizeTumblrBlogName(blogName);
  const cleanId = postId.trim();
  if (cleanName === null || cleanId === '') return null;
  return `https://${cleanName}.tumblr.com/post/${encodeURIComponent(cleanId)}`;
}

export async function fetchTumblrPostNotes(
  blogIdentifier: string,
  postId: string,
  accessToken: string,
  options?: { fetchImpl?: typeof fetch; signal?: AbortSignal },
): Promise<Record<string, unknown>> {
  const url = new URL(fixedApiUrl(`/v2/blog/${encodeURIComponent(blogIdentifier)}/notes`));
  url.searchParams.set('id', postId);
  url.searchParams.set('mode', 'conversation');
  const body = await tumblrJson(
    url.toString(),
    { method: 'GET', headers: authHeaders(accessToken), signal: options?.signal },
    options?.fetchImpl ?? fetch,
    [accessToken],
    { stage: 'profile' },
  );
  const response = recordOf(body.response);
  if (response === null) throw new TumblrError('api_error', 'Tumblr did not return the post notes.', 502);
  return response;
}

export async function createTumblrPost(
  input: CreateTumblrPostInput,
): Promise<TumblrCreatedPost> {
  const trimmedText = assertTumblrTextAllowed(input.text);
  const mediaInput = input.mediaItems !== undefined && input.mediaItems.length > 0 ? input.mediaItems : input.media;
  if (trimmedText === '' && (mediaInput === undefined || mediaInput === null)) {
    throw new TumblrError('content_rejected', 'Tumblr post needs text or media.', 400);
  }
  const blogName = normalizeTumblrBlogName(input.blogName);
  if (blogName === null) {
    throw new TumblrError(
      'api_error',
      'Tumblr blog name is missing or invalid. Reconnect the blog before publishing.',
      400,
    );
  }
  const blogIdentifier = input.blogIdentifier.trim();
  if (blogIdentifier === '') {
    throw new TumblrError(
      'api_error',
      'Tumblr blog identifier is missing. Reconnect the blog before publishing.',
      400,
    );
  }
  const blogPath = encodeURIComponent(blogIdentifier);
  const url = fixedApiUrl(`/v2/blog/${blogPath}/posts`);
  const headers = authHeaders(input.accessToken);
  let init: RequestInit;
  if (mediaInput === undefined || mediaInput === null) {
    init = {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildTumblrNpfPayload(trimmedText)),
      signal: input.signal,
    };
  } else {
    const form = buildTumblrMultipart(trimmedText, mediaInput);
    init = {
      method: 'POST',
      headers,
      body: form,
      signal: input.signal,
    };
  }
  const body = await tumblrJson(
    url,
    init,
    input.fetchImpl ?? fetch,
    [input.accessToken],
    { stage: 'publish', postCreation: true },
  );
  const response = recordOf(body.response);
  const rawId = response === null ? null : response.id;
  const id = typeof rawId === 'number' && Number.isFinite(rawId)
    ? String(rawId)
    : stringOf(rawId);
  if (id === null) {
    throw new TumblrError(
      'publish_unknown',
      'Tumblr created the post but returned no post id. Check the blog before retrying.',
      502,
    );
  }
  const postUrl = tumblrPostUrl(blogName, id);
  if (postUrl === null) {
    throw new TumblrError(
      'publish_unknown',
      'Tumblr created the post but the blog URL could not be built. Check the blog before retrying.',
      502,
    );
  }
  return { id, url: postUrl };
}
