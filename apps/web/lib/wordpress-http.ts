import { WordpressError } from '@/lib/errors';
import { PinnedResponseTooLargeError } from '@/lib/ssrf/pinned-request';
import { resolvePublicHost } from '@/lib/ssrf/resolve-public-host';
import {
  WORDPRESS_FRONT_MAX_BYTES,
  WORDPRESS_JSON_MAX_BYTES,
  WORDPRESS_MAX_REDIRECTS,
  WORDPRESS_URL_MAX_LENGTH,
  WORDPRESS_USER_AGENT,
  endpointUrl,
  invalidUrl,
  isHtmlResponse,
  mapHttpFailure,
  normalizeWordpressSiteUrl,
  queryRoot,
  resolveDeps,
  restRootFromLink,
  sameOrigin,
  stringIdOf,
  stripTrailingSlashes,
  wordpressAuthHeader,
  wordpressProviderAccountId,
  type ResolvedDeps,
  type WordpressConnectionInfo,
  type WordpressDeps,
  type WordpressErrorContext,
  type WordpressRestRoot,
  type WordpressSiteInfo,
  type WordpressUserInfo,
} from '@/lib/wordpress-core';

type WordpressRequestBody = Uint8Array | string | undefined;

interface FetchOptions {
  method?: 'GET' | 'POST' | 'HEAD';
  headers?: Readonly<Record<string, string>>;
  body?: WordpressRequestBody;
  timeoutMs?: number;
  maxBytes?: number;
  authorization?: string;
  accountCredentials?: { username: string; password: string };
}

interface FetchResult {
  response: Response;
  bodyText: string;
  finalUrl: string;
}

function errorCodeOf(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('code' in error)) return '';
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : '';
}

function isTimeoutError(error: unknown): boolean {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return true;
    if (/timeout|timed out/i.test(error.message)) return true;
  }
  const code = errorCodeOf(error);
  return code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ESOCKETTIMEDOUT';
}

function isNetworkError(error: unknown): boolean {
  const code = errorCodeOf(error);
  return (
    code.startsWith('ECONN') ||
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'EHOSTUNREACH' ||
    code === 'ENETUNREACH' ||
    code === 'EPIPE' ||
    code === 'UND_ERR_SOCKET'
  );
}

type WordpressMethod = 'GET' | 'POST' | 'HEAD';

function parseWordpressRequestUrl(value: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw invalidUrl();
  }
  if (parsed.protocol !== 'https:') {
    throw new WordpressError('insecure_url', 'WordPress requires HTTPS. Refusing to send credentials over HTTP.');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new WordpressError('invalid_url', 'WordPress URLs must not contain credentials.');
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    throw new WordpressError('port_blocked', 'WordPress sites must use the standard HTTPS port (443).');
  }
  return parsed;
}

async function resolveWordpressHost(parsed: URL, deps: ResolvedDeps): Promise<readonly string[]> {
  const resolved = await resolvePublicHost(parsed.hostname, deps.lookup);
  if (resolved.ok) return resolved.addresses;
  if (resolved.reason === 'not-public') {
    throw new WordpressError(
      'unsafe_host',
      'That WordPress site address points to a private or unsafe network address and cannot be contacted.',
    );
  }
  throw new WordpressError(
    'network_error',
    'Could not resolve the WordPress site host. Check the site URL and try again.',
  );
}

function wordpressRequestHeaders(
  baseHeaders: Readonly<Record<string, string>> | undefined,
  authorization: string | undefined,
): Record<string, string> {
  const headers: Record<string, string> = {
    'user-agent': WORDPRESS_USER_AGENT,
    accept: 'application/json, text/plain, */*',
    ...(baseHeaders === undefined ? {} : baseHeaders),
  };
  if (authorization !== undefined) headers.authorization = authorization;
  return headers;
}

async function sendWordpressRequest(
  parsed: URL,
  addresses: readonly string[],
  method: WordpressMethod,
  headers: Record<string, string>,
  body: WordpressRequestBody,
  timeoutMs: number,
  maxBytes: number,
  deps: ResolvedDeps,
  context: WordpressErrorContext,
): Promise<Response> {
  const ambiguous = method === 'POST' && (context === 'post' || context === 'media');
  try {
    return await deps.request(parsed.toString(), addresses, {
      method,
      headers,
      ...(body === undefined ? {} : { body }),
      timeoutMs,
      maxBytes,
      ...(deps.signal === undefined ? {} : { signal: deps.signal }),
    });
  } catch (error) {
    if (error instanceof PinnedResponseTooLargeError) {
      throw new WordpressError(
        'invalid_response',
        context === 'post'
          ? 'WordPress returned a response that was too large to read. The post may still have been created; check WordPress before retrying.'
          : 'WordPress returned a response that was too large to read.',
        { ambiguous, cause: error },
      );
    }
    if (isTimeoutError(error)) {
      throw new WordpressError(
        'timeout',
        'The WordPress site did not respond in time.',
        { ambiguous, cause: error },
      );
    }
    if (isNetworkError(error)) {
      throw new WordpressError(
        'network_error',
        'Could not reach the WordPress site. Check the site URL and network availability.',
        { ambiguous, cause: error },
      );
    }
    throw new WordpressError(
      'network_error',
      'Could not reach the WordPress site. Check the site URL and try again.',
      { ambiguous, cause: error },
    );
  }
}

interface RedirectState {
  url: string;
  method: WordpressMethod;
  body: WordpressRequestBody;
}

function isRedirectStatus(status: number): boolean {
  return status >= 300 && status < 400;
}

function redirectStateAfter(
  response: Response,
  parsed: URL,
  hop: number,
  method: WordpressMethod,
  body: WordpressRequestBody,
  origin: string,
): RedirectState {
  const location = response.headers.get('location');
  if (location === null || location === '') {
    throw new WordpressError('redirect_not_followed', 'The WordPress site returned an empty redirect.');
  }
  if (hop === WORDPRESS_MAX_REDIRECTS) {
    throw new WordpressError('redirect_not_followed', 'The WordPress site redirected too many times.');
  }
  let next: URL;
  try {
    next = new URL(location, parsed);
  } catch {
    throw new WordpressError('redirect_not_followed', 'The WordPress site returned an invalid redirect.');
  }
  if (next.protocol !== 'https:') {
    throw new WordpressError(
      'cross_origin_redirect',
      'The WordPress site redirected to an insecure HTTP address. Credentials are never sent over HTTP; check the site URL.',
    );
  }
  if (!sameOrigin(next.toString(), origin)) {
    throw new WordpressError(
      'cross_origin_redirect',
      'The WordPress site redirected to another domain. Credentials are never forwarded to a different site; check the site URL.',
    );
  }
  let nextMethod = method;
  let nextBody = body;
  if (method !== 'GET' && method !== 'HEAD') {
    if (response.status !== 307 && response.status !== 308) {
      throw new WordpressError(
        'redirect_not_followed',
        'The WordPress site redirected a write request with a method-changing redirect. Check the REST API URL and permalinks.',
      );
    }
  } else if (response.status === 303) {
    nextMethod = 'GET';
    nextBody = undefined;
  }
  return { url: next.toString(), method: nextMethod, body: nextBody };
}

export async function pinnedWordpressFetch(
  url: string,
  options: FetchOptions,
  deps: ResolvedDeps,
  context: WordpressErrorContext,
): Promise<FetchResult> {
  const method: WordpressMethod = options.method === undefined ? 'GET' : options.method;
  const timeoutMs = options.timeoutMs === undefined ? deps.timeoutMs : options.timeoutMs;
  const maxBytes = options.maxBytes === undefined ? WORDPRESS_JSON_MAX_BYTES : options.maxBytes;
  const origin = new URL(url).origin;
  let currentUrl = url;
  let currentMethod = method;
  let currentBody = options.body;

  for (let hop = 0; hop <= WORDPRESS_MAX_REDIRECTS; hop += 1) {
    const parsed = parseWordpressRequestUrl(currentUrl);
    const addresses = await resolveWordpressHost(parsed, deps);
    const headers = wordpressRequestHeaders(options.headers, options.authorization);
    const response = await sendWordpressRequest(
      parsed,
      addresses,
      currentMethod,
      headers,
      currentBody,
      timeoutMs,
      maxBytes,
      deps,
      context,
    );
    if (isRedirectStatus(response.status)) {
      let redirect: ReturnType<typeof redirectStateAfter>;
      try {
        redirect = redirectStateAfter(response, parsed, hop, currentMethod, currentBody, origin);
      } catch (error) {
        await response.body?.cancel();
        throw error;
      }
      await response.body?.cancel();
      currentUrl = redirect.url;
      currentMethod = redirect.method;
      currentBody = redirect.body;
      continue;
    }
    let bodyBuffer: Buffer;
    try {
      bodyBuffer = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      throw new WordpressError(
        isTimeoutError(error) ? 'timeout' : 'network_error',
        'The WordPress site did not return a complete response.',
        { ambiguous: currentMethod === 'POST' && (context === 'post' || context === 'media'), cause: error },
      );
    }
    return { response, bodyText: bodyBuffer.toString('utf8'), finalUrl: parsed.toString() };
  }
  throw new WordpressError('redirect_not_followed', 'The WordPress site redirected too many times.');
}

export async function expectJsonObject(result: FetchResult, context: WordpressErrorContext): Promise<Record<string, unknown>> {
  const { response, bodyText } = result;
  if (!response.ok) throw mapHttpFailure(response, bodyText, context);
  const ambiguous = context === 'post' || context === 'media';
  if (isHtmlResponse(response, bodyText)) {
    throw new WordpressError(
      'rest_disabled',
      'The site returned an HTML page instead of the WordPress REST API. Check the site URL and whether a security plugin or WAF is blocking the REST API.',
      { statusCode: response.status, ...(ambiguous ? { ambiguous: true } : {}) },
    );
  }
  try {
    const parsed: unknown = JSON.parse(bodyText);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('not an object');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new WordpressError(
      'invalid_response',
      'WordPress returned an invalid API response. Check the site URL and REST API configuration.',
      { statusCode: response.status, ...(ambiguous ? { ambiguous: true } : {}) },
    );
  }
}

export async function discoverWordpressRestRoot(siteBaseInput: string, deps?: WordpressDeps): Promise<WordpressRestRoot> {
  const siteBase = normalizeWordpressSiteUrl(siteBaseInput);
  const resolvedDeps = resolveDeps(deps);
  const result = await pinnedWordpressFetch(
    `${siteBase}/`,
    {
      method: 'GET',
      timeoutMs: resolvedDeps.discoveryTimeoutMs,
      maxBytes: WORDPRESS_FRONT_MAX_BYTES,
    },
    resolvedDeps,
    'site',
  );
  const linkHeader = result.response.headers.get('link');
  if (linkHeader !== null && linkHeader.trim() !== '') {
    const linked = restRootFromLink(siteBase, linkHeader, result.finalUrl);
    if (linked !== null) return linked;
  }
  return queryRoot(siteBase);
}

export function wordpressRestEndpoint(
  restRoot: WordpressRestRoot,
  path: string,
  query: Record<string, string> = {},
): string {
  return endpointUrl(restRoot, path, query);
}

const MAX_WORDPRESS_DISPLAY_NAME_LENGTH = 200;
const MAX_WORDPRESS_USER_ID_LENGTH = 20;

function truncateWordpressText(value: string, max: number): string {
  const points = Array.from(value);
  return points.length <= max ? value : points.slice(0, max).join('');
}

function httpsUrlOrUndefined(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.length > WORDPRESS_URL_MAX_LENGTH) return undefined;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function avatarOf(value: unknown): string | undefined {
  if (typeof value === 'string') return httpsUrlOrUndefined(value);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  for (const size of ['96', '48', '24', '64', '32']) {
    const avatar = httpsUrlOrUndefined(record[size]);
    if (avatar !== undefined) return avatar;
  }
  for (const entry of Object.values(record)) {
    const avatar = httpsUrlOrUndefined(entry);
    if (avatar !== undefined) return avatar;
  }
  return undefined;
}

function httpsUrlOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '' || value.trim().length > WORDPRESS_URL_MAX_LENGTH) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' ? stripTrailingSlashes(parsed.toString()) : null;
  } catch {
    return null;
  }
}

export async function fetchWordpressSiteInfo(
  restRoot: WordpressRestRoot,
  auth?: { username: string; password: string },
  deps?: WordpressDeps,
): Promise<WordpressSiteInfo> {
  const resolvedDeps = resolveDeps(deps);
  const url = endpointUrl(restRoot, '');
  const authorization = auth === undefined ? undefined : wordpressAuthHeader(auth.username, auth.password);
  const result = await pinnedWordpressFetch(
    url,
    {
      method: 'GET',
      ...(authorization === undefined ? {} : { authorization }),
      maxBytes: WORDPRESS_JSON_MAX_BYTES,
    },
    resolvedDeps,
    'site',
  );
  const body = await expectJsonObject(result, 'site');
  const siteName =
    typeof body.name === 'string' && body.name.trim() !== ''
      ? truncateWordpressText(body.name.trim(), MAX_WORDPRESS_DISPLAY_NAME_LENGTH)
      : null;
  const home = httpsUrlOrNull(body.home) ?? restRoot.siteBase;
  return {
    siteBase: restRoot.siteBase,
    siteUrl: restRoot.siteBase,
    home,
    siteName,
  };
}

function assertWordpressCapabilities(raw: unknown): void {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return;
  const capabilities = raw as Record<string, unknown>;
  if (capabilities.publish_posts === false) {
    throw new WordpressError(
      'permission_denied',
      'This WordPress user cannot publish posts (publish_posts is disabled). Use an Author/Editor/Administrator account or adjust its role.',
      { statusCode: 403 },
    );
  }
  if (capabilities.upload_files === false) {
    throw new WordpressError(
      'permission_denied',
      'This WordPress user cannot upload media (upload_files is disabled). Use an Author/Editor/Administrator account or adjust its role.',
      { statusCode: 403 },
    );
  }
}

export async function checkWordpressCredential(
  restRoot: WordpressRestRoot,
  credentials: { username: string; password: string },
  deps?: WordpressDeps,
): Promise<WordpressUserInfo> {
  const resolvedDeps = resolveDeps(deps);
  const username = credentials.username.trim();
  const password = credentials.password.replace(/\s+/g, '');
  if (username === '') throw invalidUrl('WordPress username is required.');
  if (password === '') throw invalidUrl('WordPress Application Password is required.');
  const url = endpointUrl(restRoot, 'wp/v2/users/me', { context: 'edit' });
  const result = await pinnedWordpressFetch(
    url,
    {
      method: 'GET',
      authorization: wordpressAuthHeader(username, password),
      maxBytes: WORDPRESS_JSON_MAX_BYTES,
    },
    resolvedDeps,
    'credential',
  );
  const body = await expectJsonObject(result, 'credential');
  assertWordpressCapabilities(body.capabilities);
  const id = stringIdOf(body.id);
  if (id === '' || id.length > MAX_WORDPRESS_USER_ID_LENGTH || !/^\d+$/.test(id)) {
    throw new WordpressError(
      'invalid_response',
      'WordPress returned an unexpected user profile for this Application Password.',
      { statusCode: 200 },
    );
  }
  const slug =
    typeof body.slug === 'string' && body.slug !== '' ? truncateWordpressText(body.slug, MAX_WORDPRESS_DISPLAY_NAME_LENGTH) : null;
  const name =
    typeof body.name === 'string' && body.name !== '' ? truncateWordpressText(body.name, MAX_WORDPRESS_DISPLAY_NAME_LENGTH) : null;
  const avatar = avatarOf(body.avatar_urls);
  return {
    id,
    username,
    name: name ?? slug ?? username,
    ...(avatar === undefined ? {} : { avatar }),
  };
}

export async function testWordpressConnection(
  input: { siteUrl: string; username: string; applicationPassword: string },
  deps?: WordpressDeps,
): Promise<WordpressConnectionInfo> {
  const siteBase = normalizeWordpressSiteUrl(input.siteUrl);
  const username = input.username.trim();
  const password = input.applicationPassword.replace(/\s+/g, '');
  if (username === '') throw invalidUrl('WordPress username is required.');
  if (password === '') throw invalidUrl('WordPress Application Password is required.');
  const restRoot = await discoverWordpressRestRoot(siteBase, deps);
  const site = await fetchWordpressSiteInfo(restRoot, { username, password }, deps);
  const user = await checkWordpressCredential(restRoot, { username, password }, deps);
  return {
    restRoot,
    siteUrl: site.siteUrl,
    home: site.home,
    siteName: site.siteName,
    providerAccountId: wordpressProviderAccountId(siteBase, user.id),
    userId: user.id,
    username: user.username,
    name: user.name,
    ...(user.avatar === undefined ? {} : { avatar: user.avatar }),
  };
}
