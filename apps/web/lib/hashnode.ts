import { HashnodeError, TimeoutError } from '@/lib/errors';
import { HASHNODE_IMAGE_MAX_BYTES } from '@/lib/hashnode-limits';
import {
  assertHashnodeContent,
  assertHashnodeTitle,
  buildHashnodeMarkdown,
} from '@/lib/hashnode-markdown';
import { outboundFetch, OUTBOUND_UPLOAD_TIMEOUT_MS } from '@/lib/outbound-fetch';
import { scrubErrorText } from '@/lib/scrub-error-text';

export const HASHNODE_GRAPHQL_ENDPOINT = 'https://gql-beta.hashnode.com/';
const HASHNODE_PUBLICATIONS_PAGE_SIZE = 20;
const HASHNODE_MAX_PUBLICATION_PAGES = 50;
const HASHNODE_MAX_MEMBER_PAGES = 50;
const HASHNODE_GRAPHQL_TIMEOUT_MS = 30_000;
const HASHNODE_DETAIL_MAX_CHARS = 500;

const PUBLICATION_FIELDS = `
  id
  title
  displayTitle
  url
  canonicalURL
  favicon
  isTeam
  author { id username name profilePicture }
  domainInfo {
    hashnodeSubdomain
    domain { host ready }
    wwwPrefixedDomain { host ready }
  }
`;

const USER_FIELDS = 'id username name profilePicture';

export const HASHNODE_ME_QUERY = `query HashnodeMe { me { ${USER_FIELDS} } }`;

export const HASHNODE_PUBLICATIONS_QUERY = `
  query HashnodePublications($after: String) {
    me {
      ${USER_FIELDS}
      publications(first: ${HASHNODE_PUBLICATIONS_PAGE_SIZE}, after: $after) {
        edges {
          node { ${PUBLICATION_FIELDS} }
          cursor
        }
        pageInfo { endCursor hasNextPage }
      }
    }
  }
`;

export const HASHNODE_PUBLICATION_QUERY = `
  query HashnodePublication($id: ObjectId, $host: String) {
    me { ${USER_FIELDS} }
    publication(id: $id, host: $host) { ${PUBLICATION_FIELDS} }
  }
`;

export const HASHNODE_PUBLICATION_MEMBERS_QUERY = `
  query HashnodePublicationMembers($id: ObjectId!, $after: String) {
    publication(id: $id) {
      members(first: 20, after: $after) {
        edges { node { id role user { id } } cursor }
        pageInfo { endCursor hasNextPage }
      }
    }
  }
`;

export const HASHNODE_PUBLISH_POST_MUTATION = `
  mutation HashnodePublishPost($input: PublishPostInput!) {
    publishPost(input: $input) {
      post { id slug url }
    }
  }
`;

export const HASHNODE_CREATE_IMAGE_UPLOAD_URL_MUTATION = `
  mutation HashnodeCreateImageUploadURL($input: CreateImageUploadInput!) {
    createImageUploadURL(input: $input) {
      presignedPut { url cdnUrl key }
    }
  }
`;

export const HASHNODE_CONFIRM_IMAGE_UPLOAD_MUTATION = `
  mutation HashnodeConfirmImageUpload($input: ConfirmImageUploadInput!) {
    confirmImageUpload(input: $input) {
      ok
      cdnUrl
    }
  }
`;

export interface HashnodeUser {
  id: string;
  username: string | null;
  name: string | null;
  profilePicture: string | null;
}

interface HashnodeDomain {
  host: string | null;
  ready: boolean | null;
}

interface HashnodeDomainInfo {
  hashnodeSubdomain: string | null;
  domain: HashnodeDomain | null;
  wwwPrefixedDomain: HashnodeDomain | null;
}

export interface HashnodePublication {
  id: string;
  title: string;
  displayTitle: string;
  url: string;
  host: string;
  canonicalURL: string | null;
  favicon: string | null;
  isTeam: boolean;
  author: HashnodeUser | null;
  domainInfo: HashnodeDomainInfo;
}

export interface HashnodePublicationList {
  user: HashnodeUser;
  publications: HashnodePublication[];
}

export interface HashnodePublishedPost {
  id: string;
  slug: string;
  url: string;
}

export interface HashnodeUploadedImage {
  key: string;
  cdnUrl: string;
}

interface HashnodeRequestOptions {
  pat?: string;
  operation: 'read' | 'media' | 'publish';
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface GraphqlIssue {
  code: string | null;
  message: string;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function recordOf(value: unknown): UnknownRecord | null {
  return isRecord(value) ? value : null;
}

function stringOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function booleanOf(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function errorNameOf(error: unknown): string {
  if (!isRecord(error) && !(error instanceof Error)) return '';
  const name = (error as { name?: unknown }).name;
  return typeof name === 'string' ? name : '';
}

function isTimeoutOrAbort(error: unknown): boolean {
  if (error instanceof TimeoutError) return true;
  const name = errorNameOf(error);
  return name === 'TimeoutError' || name === 'AbortError';
}

function scrubDetail(text: string, pat?: string): string {
  let value = text;
  if (pat !== undefined && pat !== '') value = value.split(pat).join('[redacted]');
  value = value.replace(/Authorization\s*[:=]\s*[^\s,;"']+/gi, 'Authorization=[redacted]');
  return scrubErrorText(value, HASHNODE_DETAIL_MAX_CHARS);
}

function hashnodeMessage(code: HashnodeError['code']): string {
  switch (code) {
    case 'unauthorized':
      return 'Hashnode rejected the Personal Access Token. Reconnect the Hashnode account.';
    case 'plan_required':
      return 'This Hashnode publication does not have an active Hashnode Pro plan. Activate Pro on the publication and try again.';
    case 'publication_permission':
      return 'This Hashnode account does not have permission to publish in the selected publication.';
    case 'publication_not_found':
      return 'The selected Hashnode publication was not found. Reconnect the account and choose an existing Pro publication.';
    case 'rate_limited':
      return 'Hashnode rate-limited the request. Try again later.';
    case 'content_rejected':
      return 'Hashnode rejected the post content. Check the title and text and try again.';
    case 'publish_unknown':
      return 'Hashnode did not confirm whether the post was published. Check the publication before trying again.';
    case 'transient':
      return 'Hashnode is temporarily unavailable. Try again shortly.';
    case 'redirect_blocked':
      return 'Hashnode returned an unexpected redirect, so the request was stopped to protect your token.';
    case 'api_error':
      return 'Hashnode returned an unexpected response.';
  }
}

function hashNodeError(
  code: HashnodeError['code'],
  status: number,
  options: { detail?: string; retryAfterSeconds?: number } = {},
): HashnodeError {
  return new HashnodeError(code, hashnodeMessage(code), status, options);
}

function requireHashnodePat(pat: string): string {
  const cleaned = pat.trim();
  if (cleaned === '') {
    throw new HashnodeError('unauthorized', 'Hashnode Personal Access Token is required.', 401);
  }
  return cleaned;
}

function requireHashnodePublicationId(value: string): string {
  const publicationId = value.trim();
  if (publicationId === '') {
    throw new HashnodeError(
      'publication_not_found',
      'Hashnode account is missing its publication ID. Reconnect the account.',
      400,
    );
  }
  return publicationId;
}

interface HashnodeRequestOverrides {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
}

function requestOverridesOf(overrides: HashnodeRequestOverrides): HashnodeRequestOverrides {
  return {
    ...(overrides.signal === undefined ? {} : { signal: overrides.signal }),
    ...(overrides.fetchImpl === undefined ? {} : { fetchImpl: overrides.fetchImpl }),
    ...(overrides.timeoutMs === undefined ? {} : { timeoutMs: overrides.timeoutMs }),
  };
}

function requestOptionsOf(
  pat: string,
  operation: HashnodeRequestOptions['operation'],
  overrides: HashnodeRequestOverrides,
): HashnodeRequestOptions {
  return {
    pat,
    operation,
    ...requestOverridesOf(overrides),
  };
}

function retryAfterSecondsOf(response: Response): number | undefined {
  const raw = response.headers.get('retry-after');
  if (raw === null || raw.trim() === '') return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const date = Date.parse(raw);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

function authorizationHeaders(pat?: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (pat !== undefined && pat !== '') headers.Authorization = pat;
  return headers;
}

async function sendRequest(
  url: string,
  init: RequestInit,
  options: HashnodeRequestOptions,
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? HASHNODE_GRAPHQL_TIMEOUT_MS;
  const requestInit: RequestInit = {
    ...init,
    redirect: 'manual',
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  };
  if (options.fetchImpl === undefined) {
    return outboundFetch(url, requestInit, timeoutMs);
  }
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = options.signal === undefined
    ? timeoutSignal
    : AbortSignal.any([options.signal, timeoutSignal]);
  return options.fetchImpl(url, { ...requestInit, signal });
}

function thrownRequestError(error: unknown, options: HashnodeRequestOptions): HashnodeError {
  if (isTimeoutOrAbort(error)) {
    const code: HashnodeError['code'] = options.operation === 'publish' ? 'publish_unknown' : 'transient';
    return hashNodeError(code, 504, {
      detail: scrubDetail(error instanceof Error ? error.message : 'request timed out', options.pat),
    });
  }
  const detail = error instanceof Error ? error.message : 'network request failed';
  return hashNodeError('transient', 503, { detail: scrubDetail(detail, options.pat) });
}

function graphqlIssuesOf(body: unknown): GraphqlIssue[] {
  const record = recordOf(body);
  if (record === null) return [];
  const errors = arrayOf(record.errors);
  const issues: GraphqlIssue[] = [];
  for (const entry of errors) {
    const error = recordOf(entry);
    if (error === null) continue;
    const message = typeof error.message === 'string' ? error.message : '';
    const extensions = recordOf(error.extensions);
    const extensionCode = extensions === null ? null : stringOf(extensions.code);
    const prefixMatch = /^([A-Z][A-Z0-9_]+):/.exec(message);
    const code = extensionCode ?? (prefixMatch === null ? null : prefixMatch[1] ?? null);
    issues.push({ code, message });
  }
  return issues;
}

function issueMatches(issue: GraphqlIssue, pattern: RegExp): boolean {
  return pattern.test(issue.message) || (issue.code !== null && pattern.test(issue.code));
}

function classifyIssues(
  issues: readonly GraphqlIssue[],
  rawBody: string,
  body: unknown,
  status: number,
  pat: string | undefined,
  retryAfterSeconds: number | undefined,
): HashnodeError | null {
  if (issues.length === 0) return null;
  const combinedText = `${issues.map((issue) => issue.message).join('\n')}\n${rawBody}`;
  const detailSource = issues.map((issue) => issue.message).filter((message) => message !== '').join(' | ');
  const detail = scrubDetail(detailSource === '' ? rawBody : detailSource, pat);
  const options = {
    detail,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  };
  const bodyHasPro = /active Pro plan|Hashnode Pro plan|does not have an active Pro plan/i.test(combinedText);
  const hasCode = (code: string): boolean => issues.some((issue) => issue.code === code);
  if (
    hasCode('UNAUTHENTICATED') ||
    bodyHasPro === false &&
      (combinedText.match(/UNAUTHENTICATED|not authenticated|invalid personal access token|invalid token/i) !== null)
  ) {
    return hashNodeError('unauthorized', status, options);
  }
  if (bodyHasPro) return hashNodeError('plan_required', status, options);
  if (
    hasCode('FORBIDDEN') ||
    combinedText.includes('FORBIDDEN')
  ) {
    return hashNodeError('publication_permission', status, options);
  }
  if (hasCode('NOT_FOUND') || /\bNOT_FOUND\b/.test(combinedText)) {
    return hashNodeError('publication_not_found', status, options);
  }
  if (
    hasCode('RATE_LIMITED') ||
    hasCode('TOO_MANY_REQUESTS') ||
    issueMatches({ code: null, message: combinedText }, /rate limit|too many requests/i)
  ) {
    return hashNodeError('rate_limited', status, {
      ...options,
      retryAfterSeconds: retryAfterSeconds ?? options.retryAfterSeconds,
    });
  }
  if (
    hasCode('BAD_USER_INPUT') ||
    hasCode('BAD_REQUEST') ||
    hasCode('VALIDATION_ERROR') ||
    issueMatches({ code: null, message: combinedText }, /BAD_USER_INPUT|validation/i)
  ) {
    return hashNodeError('content_rejected', status, options);
  }
  if (hasCode('REDIRECT') || body === undefined) {
    return hashNodeError('api_error', status, options);
  }
  return hashNodeError('api_error', status, options);
}

function classifyHttpFailure(
  status: number,
  rawBody: string,
  pat: string | undefined,
  retryAfterSeconds: number | undefined,
): HashnodeError {
  const detail = scrubDetail(rawBody, pat);
  const options = {
    ...(detail === '' ? {} : { detail }),
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  };
  if (status === 401) return hashNodeError('unauthorized', status, options);
  if (status === 403) {
    if (/active Pro plan|Hashnode Pro/i.test(rawBody)) return hashNodeError('plan_required', status, options);
    return hashNodeError('publication_permission', status, options);
  }
  if (status === 404) return hashNodeError('publication_not_found', status, options);
  if (status === 429) return hashNodeError('rate_limited', status, options);
  if (status === 408 || status >= 500) return hashNodeError('transient', status, options);
  if (status === 400) return hashNodeError('content_rejected', status, options);
  return hashNodeError('api_error', status, options);
}

function isRedirectResponse(response: Response): boolean {
  return (response.status >= 300 && response.status < 400) || response.type === 'opaqueredirect';
}

async function sendGraphqlRequest(
  query: string,
  variables: Record<string, unknown>,
  options: HashnodeRequestOptions,
): Promise<Response> {
  try {
    return await sendRequest(
      HASHNODE_GRAPHQL_ENDPOINT,
      {
        method: 'POST',
        headers: authorizationHeaders(options.pat),
        body: JSON.stringify({ query, variables }),
      },
      options,
    );
  } catch (error) {
    throw thrownRequestError(error, options);
  }
}

function parseJsonOrUndefined(rawBody: string): unknown {
  if (rawBody.trim() === '') return undefined;
  try {
    return JSON.parse(rawBody) as unknown;
  } catch {
    return undefined;
  }
}

function throwClassifiedIssues(
  body: UnknownRecord | null,
  rawBody: string,
  parsed: unknown,
  status: number,
  pat: string | undefined,
  retryAfterSeconds: number | undefined,
): void {
  const issues = graphqlIssuesOf(body);
  if (issues.length === 0) return;
  const classified = classifyIssues(issues, rawBody, parsed, status, pat, retryAfterSeconds);
  if (classified !== null) throw classified;
}

function throwHttpFailureWithBody(
  status: number,
  rawBody: string,
  pat: string | undefined,
  retryAfterSeconds: number | undefined,
): never {
  const detail = scrubDetail(rawBody, pat);
  if (/Publication does not have an active Pro plan/i.test(rawBody)) {
    throw hashNodeError('plan_required', status, { detail });
  }
  if (/UNAUTHENTICATED/i.test(rawBody)) {
    throw hashNodeError('unauthorized', status, { detail });
  }
  if (/FORBIDDEN/i.test(rawBody)) {
    throw hashNodeError('publication_permission', status, { detail });
  }
  throw classifyHttpFailure(status, rawBody, pat, retryAfterSeconds);
}

function graphqlPayloadErrorCode(options: HashnodeRequestOptions): HashnodeError['code'] {
  return options.operation === 'publish' ? 'publish_unknown' : 'api_error';
}

function requireGraphqlData(
  body: UnknownRecord | null,
  rawBody: string,
  options: HashnodeRequestOptions,
  status: number,
): UnknownRecord {
  const detail = scrubDetail(rawBody, options.pat);
  if (body === null) {
    throw hashNodeError(graphqlPayloadErrorCode(options), status, { detail });
  }
  if (isRecord(body.errors) || (Array.isArray(body.errors) && body.errors.length > 0)) {
    throw hashNodeError('api_error', status, { detail });
  }
  const data = recordOf(body.data);
  if (data === null) {
    throw hashNodeError(graphqlPayloadErrorCode(options), status, { detail });
  }
  return data;
}

async function hashnodeGraphql(
  query: string,
  variables: Record<string, unknown>,
  options: HashnodeRequestOptions,
): Promise<UnknownRecord> {
  const response = await sendGraphqlRequest(query, variables, options);
  if (isRedirectResponse(response)) {
    throw hashNodeError('redirect_blocked', response.status === 0 ? 502 : response.status);
  }
  let rawBody = '';
  try {
    rawBody = await response.text();
  } catch (error) {
    throw thrownRequestError(error, options);
  }
  const parsed = parseJsonOrUndefined(rawBody);
  const body = recordOf(parsed);
  const retryAfterSeconds = retryAfterSecondsOf(response);
  throwClassifiedIssues(body, rawBody, parsed, response.status, options.pat, retryAfterSeconds);
  if (!response.ok) {
    throwHttpFailureWithBody(response.status, rawBody, options.pat, retryAfterSeconds);
  }
  return requireGraphqlData(body, rawBody, options, response.status);
}

function stripOuterSlashes(value: string): string {
  let result = value;
  while (result.startsWith('/')) result = result.slice(1);
  while (result.endsWith('/')) result = result.slice(0, -1);
  return result;
}

function normalizeHost(value: string | null): string | null {
  if (value === null) return null;
  let host = value.trim().toLowerCase();
  if (host === '') return null;
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname;
    } catch {
      return null;
    }
  }
  host = stripOuterSlashes(host);
  const slash = host.indexOf('/');
  if (slash >= 0) host = host.slice(0, slash);
  const colon = host.indexOf(':');
  if (colon >= 0) host = host.slice(0, colon);
  host = host.replace(/\.$/, '');
  if (host === '' || host.includes(' ') || !/^[a-z0-9.-]+$/.test(host)) return null;
  return host;
}

function urlHostnameOf(value: string): string | null {
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}

function httpsUrlOf(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.hostname === '') return null;
  url.protocol = 'https:';
  return url.toString();
}

function normalizeDomain(value: unknown): HashnodeDomain | null {
  const record = recordOf(value);
  if (record === null) return null;
  return {
    host: normalizeHost(stringOf(record.host)),
    ready: booleanOf(record.ready),
  };
}

function normalizeDomainInfo(value: unknown): HashnodeDomainInfo {
  const record = recordOf(value);
  if (record === null) {
    return { hashnodeSubdomain: null, domain: null, wwwPrefixedDomain: null };
  }
  const subdomain = stringOf(record.hashnodeSubdomain);
  return {
    hashnodeSubdomain: subdomain === null ? null : subdomain.toLowerCase().replace(/\.$/, ''),
    domain: normalizeDomain(record.domain),
    wwwPrefixedDomain: normalizeDomain(record.wwwPrefixedDomain),
  };
}

function normalizeUser(value: unknown): HashnodeUser | null {
  const record = recordOf(value);
  if (record === null) return null;
  const id = stringOf(record.id);
  if (id === null) return null;
  return {
    id,
    username: stringOf(record.username),
    name: stringOf(record.name),
    profilePicture: httpsUrlOf(stringOf(record.profilePicture)),
  };
}

function subdomainHostOf(subdomain: string | null): string | null {
  if (subdomain === null) return null;
  return subdomain.includes('.') ? subdomain : `${subdomain}.hashnode.dev`;
}

function publicationHostOf(input: {
  url: string | null;
  domainInfo: HashnodeDomainInfo;
  fallbackHost: string | null;
}): string | null {
  if (input.url !== null) {
    const rawHost = urlHostnameOf(input.url);
    const host = rawHost === null ? null : normalizeHost(rawHost);
    if (host !== null) return host;
  }
  const domainHost = input.domainInfo.domain === null ? null : input.domainInfo.domain.host;
  const wwwHost = input.domainInfo.wwwPrefixedDomain === null ? null : input.domainInfo.wwwPrefixedDomain.host;
  const fromInfo = domainHost ?? wwwHost ?? subdomainHostOf(input.domainInfo.hashnodeSubdomain);
  const normalized = normalizeHost(fromInfo);
  if (normalized !== null) return normalized;
  return normalizeHost(input.fallbackHost);
}

function publicationUrlOf(input: {
  url: string | null;
  canonicalURL: string | null;
  host: string | null;
}): string | null {
  const direct = httpsUrlOf(input.url) ?? httpsUrlOf(input.canonicalURL);
  if (direct !== null) return direct;
  return input.host === null ? null : `https://${input.host}`;
}

function normalizePublication(value: unknown, fallbackHost: string | null = null): HashnodePublication | null {
  const record = recordOf(value);
  if (record === null) return null;
  const id = stringOf(record.id);
  if (id === null) return null;
  const domainInfo = normalizeDomainInfo(record.domainInfo);
  const rawUrl = stringOf(record.url);
  const canonicalURL = httpsUrlOf(stringOf(record.canonicalURL));
  const startHost = normalizeHost(rawUrl === null ? null : (() => {
    try {
      return new URL(rawUrl).hostname;
    } catch {
      return rawUrl;
    }
  })());
  const host = publicationHostOf({ url: httpsUrlOf(rawUrl), domainInfo, fallbackHost: startHost ?? fallbackHost });
  const url = publicationUrlOf({ url: rawUrl, canonicalURL, host });
  if (url === null || host === null) return null;
  const title = stringOf(record.title) ?? stringOf(record.displayTitle) ?? host;
  const displayTitle = stringOf(record.displayTitle) ?? title;
  return {
    id,
    title,
    displayTitle,
    url,
    host,
    canonicalURL,
    favicon: httpsUrlOf(stringOf(record.favicon)),
    isTeam: booleanOf(record.isTeam) === true,
    author: normalizeUser(record.author),
    domainInfo,
  };
}

async function fetchHashnodeMe(
  pat: string,
  options: Omit<HashnodeRequestOptions, 'pat' | 'operation'> = {},
): Promise<HashnodeUser> {
  const data = await hashnodeGraphql(HASHNODE_ME_QUERY, {}, { ...options, pat, operation: 'read' });
  const user = normalizeUser(data.me);
  if (user === null) throw hashNodeError('unauthorized', 401);
  return user;
}

export async function validateHashnodePat(
  pat: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<HashnodeUser> {
  return fetchHashnodeMe(requireHashnodePat(pat), options);
}

interface PublicationsPage {
  user: HashnodeUser;
  publications: HashnodePublication[];
  hasNextPage: boolean;
  endCursor: string | null;
}

function readPublicationsPage(data: UnknownRecord, currentUser: HashnodeUser | null): PublicationsPage {
  const pageUser = normalizeUser(data.me);
  if (pageUser === null) throw hashNodeError('unauthorized', 401);
  const me = recordOf(data.me);
  const connection = me === null ? null : recordOf(me.publications);
  if (connection === null) {
    throw hashNodeError('api_error', 502, { detail: 'Hashnode returned publications without a connection.' });
  }
  const publications: HashnodePublication[] = [];
  for (const entry of arrayOf(connection.edges)) {
    const edge = recordOf(entry);
    if (edge === null) continue;
    const publication = normalizePublication(edge.node);
    if (publication !== null) publications.push(publication);
  }
  const pageInfo = recordOf(connection.pageInfo);
  return {
    user: currentUser ?? pageUser,
    publications,
    hasNextPage: pageInfo !== null && pageInfo.hasNextPage === true,
    endCursor: pageInfo === null ? null : stringOf(pageInfo.endCursor),
  };
}

export async function listHashnodePublications(
  pat: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<HashnodePublicationList> {
  const cleaned = requireHashnodePat(pat);
  let user: HashnodeUser | null = null;
  let after: string | null = null;
  const seenCursors = new Set<string>();
  const publications = new Map<string, HashnodePublication>();
  for (let page = 0; page < HASHNODE_MAX_PUBLICATION_PAGES; page += 1) {
    const data = await hashnodeGraphql(
      HASHNODE_PUBLICATIONS_QUERY,
      after === null ? {} : { after },
      requestOptionsOf(cleaned, 'read', options),
    );
    const pageResult = readPublicationsPage(data, user);
    user = pageResult.user;
    for (const publication of pageResult.publications) {
      publications.set(publication.id, publication);
    }
    if (!pageResult.hasNextPage) {
      return { user, publications: [...publications.values()] };
    }
    if (pageResult.endCursor === null || seenCursors.has(pageResult.endCursor)) {
      throw hashNodeError('api_error', 502, { detail: 'Hashnode returned an invalid publication page cursor.' });
    }
    seenCursors.add(pageResult.endCursor);
    after = pageResult.endCursor;
  }
  throw hashNodeError('api_error', 502, { detail: 'Hashnode returned too many publication pages.' });
}

function isObjectId(value: string): boolean {
  return /^[0-9a-f]{24}$/i.test(value);
}

function normalizePublicationReference(reference: string): { id: string } | { host: string } | null {
  const trimmed = reference.trim();
  if (trimmed === '') return null;
  if (isObjectId(trimmed)) return { id: trimmed };
  const host = normalizeHost(trimmed);
  return host === null ? null : { host };
}

function collectMemberIds(members: UnknownRecord, memberIds: Set<string>): void {
  for (const entry of arrayOf(members.edges)) {
    const edge = recordOf(entry);
    const node = edge === null ? null : recordOf(edge.node);
    if (node === null) continue;
    const memberId = stringOf(node.id);
    if (memberId !== null) memberIds.add(memberId);
    const memberUser = recordOf(node.user);
    const userId = memberUser === null ? null : stringOf(memberUser.id);
    if (userId !== null) memberIds.add(userId);
  }
}

function connectionCursorOf(connection: UnknownRecord): { hasNextPage: boolean; endCursor: string | null } {
  const pageInfo = recordOf(connection.pageInfo);
  return {
    hasNextPage: pageInfo !== null && pageInfo.hasNextPage === true,
    endCursor: pageInfo === null ? null : stringOf(pageInfo.endCursor),
  };
}

async function publicationMemberIds(
  publicationId: string,
  pat: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; timeoutMs?: number },
): Promise<Set<string>> {
  const memberIds = new Set<string>();
  let after: string | null = null;
  const seenCursors = new Set<string>();
  for (let page = 0; page < HASHNODE_MAX_MEMBER_PAGES; page += 1) {
    const data = await hashnodeGraphql(
      HASHNODE_PUBLICATION_MEMBERS_QUERY,
      after === null ? { id: publicationId } : { id: publicationId, after },
      requestOptionsOf(pat, 'read', options),
    );
    const publication = recordOf(data.publication);
    const members = publication === null ? null : recordOf(publication.members);
    if (members === null) return memberIds;
    collectMemberIds(members, memberIds);
    const cursor = connectionCursorOf(members);
    if (!cursor.hasNextPage) return memberIds;
    if (cursor.endCursor === null || seenCursors.has(cursor.endCursor)) return memberIds;
    seenCursors.add(cursor.endCursor);
    after = cursor.endCursor;
  }
  return memberIds;
}

export interface ResolvedHashnodePublication {
  user: HashnodeUser;
  publication: HashnodePublication;
}

export async function resolveHashnodePublication(
  pat: string,
  reference: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<ResolvedHashnodePublication> {
  const cleaned = requireHashnodePat(pat);
  const parsed = normalizePublicationReference(reference);
  if (parsed === null) {
    throw new HashnodeError(
      'publication_not_found',
      'Enter a valid Hashnode publication ID or host.',
      400,
    );
  }
  const variables: Record<string, unknown> = 'id' in parsed ? { id: parsed.id } : { host: parsed.host };
  const data = await hashnodeGraphql(
    HASHNODE_PUBLICATION_QUERY,
    variables,
    requestOptionsOf(cleaned, 'read', options),
  );
  const user = normalizeUser(data.me);
  if (user === null) throw hashNodeError('unauthorized', 401);
  const publication = normalizePublication(data.publication, 'host' in parsed ? parsed.host : null);
  if (publication === null) throw hashNodeError('publication_not_found', 404);
  const author = publication.author;
  let owned = author !== null && author.id === user.id;
  if (!owned) {
    const memberIds = await publicationMemberIds(publication.id, cleaned, options);
    owned = memberIds.has(user.id);
  }
  if (!owned) {
    throw hashNodeError('publication_permission', 403);
  }
  return { user, publication };
}

export function hashnodePublicationMetadataOf(
  publication: HashnodePublication,
  profileSyncedAt?: string,
): Record<string, unknown> {
  const avatar = publication.favicon ?? publication.author?.profilePicture ?? null;
  return {
    title: publication.title,
    displayTitle: publication.displayTitle,
    url: publication.url,
    host: publication.host,
    domainInfo: publication.domainInfo,
    ...(avatar === null ? {} : { avatar }),
    ...(publication.favicon === null ? {} : { icon: publication.favicon }),
    isTeam: publication.isTeam,
    ...(profileSyncedAt === undefined ? {} : { profileSyncedAt }),
  };
}

export function hashnodePublicationNameOf(publication: HashnodePublication): string {
  return publication.title !== '' ? publication.title : publication.host;
}

export function buildHashnodePublishInput(input: {
  publicationId: string;
  title: string;
  contentMarkdown: string;
  coverImageUrl?: string;
}): Record<string, unknown> {
  return {
    publicationId: input.publicationId,
    title: input.title,
    contentMarkdown: input.contentMarkdown,
    ...(input.coverImageUrl === undefined || input.coverImageUrl === ''
      ? {}
      : { coverImage: input.coverImageUrl }),
  };
}

function isHashnodeImageContentType(contentType: string): contentType is 'image/jpeg' | 'image/png' {
  return contentType === 'image/jpeg' || contentType === 'image/png';
}

export interface HashnodeCoverImageInput {
  bytes: Uint8Array;
  contentType: string;
}

export function assertHashnodeCoverImage(input: HashnodeCoverImageInput): 'image/jpeg' | 'image/png' {
  if (!isHashnodeImageContentType(input.contentType)) {
    throw new HashnodeError(
      'content_rejected',
      'Hashnode cover images must be JPEG or PNG.',
      400,
    );
  }
  if (input.bytes.byteLength === 0) {
    throw new HashnodeError('content_rejected', 'Hashnode cover image is empty.', 400);
  }
  if (input.bytes.byteLength > HASHNODE_IMAGE_MAX_BYTES) {
    throw new HashnodeError(
      'content_rejected',
      `Hashnode cover image exceeds the ${HASHNODE_IMAGE_MAX_BYTES / (1024 * 1024)} MB limit.`,
      400,
    );
  }
  return input.contentType;
}

function readPresignedImageUpload(data: UnknownRecord): { uploadUrl: string; key: string } {
  const created = recordOf(data.createImageUploadURL);
  const presigned = created === null ? null : recordOf(created.presignedPut);
  const uploadUrl = presigned === null ? null : stringOf(presigned.url);
  const key = presigned === null ? null : stringOf(presigned.key);
  if (uploadUrl === null || key === null) {
    throw hashNodeError('api_error', 502, { detail: 'Hashnode returned an image upload without a URL or key.' });
  }
  return { uploadUrl, key };
}

function parseImageUploadUrl(uploadUrl: string): URL {
  let signedUrl: URL;
  try {
    signedUrl = new URL(uploadUrl);
  } catch {
    throw hashNodeError('api_error', 502, { detail: 'Hashnode returned an invalid image upload URL.' });
  }
  if (signedUrl.protocol !== 'https:') {
    throw hashNodeError('redirect_blocked', 502, { detail: 'Hashnode returned a non-https image upload URL.' });
  }
  return signedUrl;
}

async function putCoverImage(
  signedUrl: URL,
  contentType: 'image/jpeg' | 'image/png',
  bytes: Uint8Array,
  options: HashnodeRequestOptions,
): Promise<void> {
  let putResponse: Response;
  try {
    putResponse = await sendRequest(
      signedUrl.toString(),
      {
        method: 'PUT',
        headers: { 'Content-Type': contentType },
        body: new Uint8Array(bytes).buffer,
      },
      { ...options, operation: 'media', timeoutMs: options.timeoutMs ?? OUTBOUND_UPLOAD_TIMEOUT_MS },
    );
  } catch (error) {
    throw thrownRequestError(error, options);
  }
  if (isRedirectResponse(putResponse)) {
    throw hashNodeError('redirect_blocked', putResponse.status === 0 ? 502 : putResponse.status);
  }
  if (putResponse.ok) return;
  let bodyText = '';
  try {
    bodyText = await putResponse.text();
  } catch {
    bodyText = '';
  }
  const detail = scrubDetail(bodyText, options.pat);
  const retryAfterSeconds = retryAfterSecondsOf(putResponse);
  if (putResponse.status === 429) {
    throw hashNodeError('rate_limited', putResponse.status, {
      detail,
      ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
    });
  }
  if (putResponse.status === 408 || putResponse.status >= 500) {
    throw hashNodeError('transient', putResponse.status, { detail });
  }
  throw hashNodeError('api_error', putResponse.status, { detail });
}

function readConfirmedImage(data: UnknownRecord, key: string): HashnodeUploadedImage {
  const confirmed = recordOf(data.confirmImageUpload);
  const cdnUrl = confirmed === null ? null : httpsUrlOf(stringOf(confirmed.cdnUrl));
  if (confirmed === null || confirmed.ok !== true || cdnUrl === null) {
    throw hashNodeError('api_error', 502, { detail: 'Hashnode did not confirm the cover image upload.' });
  }
  return { key, cdnUrl };
}

export async function uploadHashnodeCoverImage(
  input: HashnodeCoverImageInput & {
    pat: string;
    fetchImpl?: typeof fetch;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<HashnodeUploadedImage> {
  const pat = requireHashnodePat(input.pat);
  const contentType = assertHashnodeCoverImage(input);
  const options = requestOptionsOf(pat, 'media', input);
  const createData = await hashnodeGraphql(
    HASHNODE_CREATE_IMAGE_UPLOAD_URL_MUTATION,
    { input: { contentType } },
    options,
  );
  const { uploadUrl, key } = readPresignedImageUpload(createData);
  const signedUrl = parseImageUploadUrl(uploadUrl);
  await putCoverImage(signedUrl, contentType, input.bytes, options);
  const confirmData = await hashnodeGraphql(
    HASHNODE_CONFIRM_IMAGE_UPLOAD_MUTATION,
    { input: { key } },
    options,
  );
  return readConfirmedImage(confirmData, key);
}

function trimTrailingSlashes(value: string): string {
  let result = value;
  while (result.endsWith('/')) result = result.slice(0, -1);
  return result;
}

function publicPostUrlOf(input: {
  rawUrl: string | null;
  slug: string | null;
  publicationUrl?: string | null;
  publicationHost?: string | null;
}): string | null {
  const fallbackBase = (() => {
    const direct = httpsUrlOf(input.publicationUrl ?? null);
    if (direct !== null) return trimTrailingSlashes(direct);
    const host = normalizeHost(input.publicationHost ?? null);
    return host === null ? null : `https://${host}`;
  })();
  if (input.rawUrl !== null) {
    const raw = input.rawUrl.trim();
    if (raw !== '') {
      const resolved = (() => {
        try {
          return new URL(raw, fallbackBase ?? undefined);
        } catch {
          return null;
        }
      })();
      if (resolved !== null && (resolved.protocol === 'https:' || resolved.protocol === 'http:') && resolved.hostname !== '') {
        resolved.protocol = 'https:';
        return resolved.toString();
      }
    }
  }
  if (input.slug !== null && fallbackBase !== null) {
    return `${fallbackBase}/${encodeURIComponent(input.slug)}`;
  }
  return null;
}

export interface PublishHashnodePostInput {
  pat: string;
  publicationId: string;
  publicationUrl?: string | null;
  publicationHost?: string | null;
  title: string;
  contentMarkdown: string;
  coverImageUrl?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export async function publishHashnodePost(
  input: PublishHashnodePostInput,
): Promise<HashnodePublishedPost> {
  const pat = requireHashnodePat(input.pat);
  const publicationId = requireHashnodePublicationId(input.publicationId);
  const variables = {
    input: buildHashnodePublishInput({
      publicationId,
      title: input.title,
      contentMarkdown: input.contentMarkdown,
      coverImageUrl: input.coverImageUrl,
    }),
  };
  const options = requestOptionsOf(pat, 'publish', input);
  const data = await hashnodeGraphql(HASHNODE_PUBLISH_POST_MUTATION, variables, options);
  const payload = recordOf(data.publishPost);
  const post = payload === null ? null : recordOf(payload.post);
  if (post === null) throw hashNodeError('publish_unknown', 200);
  const id = stringOf(post.id);
  const slug = stringOf(post.slug);
  const rawUrl = stringOf(post.url);
  const url = publicPostUrlOf({
    rawUrl,
    slug,
    publicationUrl: input.publicationUrl,
    publicationHost: input.publicationHost,
  });
  if (url === null || (id === null && slug === null && rawUrl === null)) {
    throw hashNodeError('publish_unknown', 200);
  }
  let postId = url;
  if (id !== null) postId = id;
  else if (slug !== null) postId = slug;
  return {
    id: postId,
    slug: slug ?? url,
    url,
  };
}

export interface CreateHashnodePostInput {
  pat: string;
  publicationId: string;
  publicationUrl?: string | null;
  publicationHost?: string | null;
  title: string;
  content: string;
  coverImage?: HashnodeCoverImageInput | null;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
}

function publishRequestOf(
  input: CreateHashnodePostInput,
  pat: string,
  publicationId: string,
  title: string,
  contentMarkdown: string,
  coverImageUrl: string | undefined,
): PublishHashnodePostInput {
  return {
    pat,
    publicationId,
    ...(input.publicationUrl === undefined ? {} : { publicationUrl: input.publicationUrl }),
    ...(input.publicationHost === undefined ? {} : { publicationHost: input.publicationHost }),
    title,
    contentMarkdown,
    ...(coverImageUrl === undefined ? {} : { coverImageUrl }),
    ...requestOverridesOf(input),
  };
}

export async function createHashnodePost(
  input: CreateHashnodePostInput,
): Promise<HashnodePublishedPost> {
  const pat = requireHashnodePat(input.pat);
  const publicationId = requireHashnodePublicationId(input.publicationId);
  const title = assertHashnodeTitle(input.title);
  const contentMarkdown = buildHashnodeMarkdown(assertHashnodeContent(input.content));
  let coverImageUrl: string | undefined;
  if (input.coverImage !== undefined && input.coverImage !== null) {
    const uploaded = await uploadHashnodeCoverImage({
      ...input.coverImage,
      pat,
      ...requestOverridesOf(input),
    });
    coverImageUrl = uploaded.cdnUrl;
  }
  return publishHashnodePost(publishRequestOf(input, pat, publicationId, title, contentMarkdown, coverImageUrl));
}

export const hashNodeQueries = {
  me: HASHNODE_ME_QUERY,
  publications: HASHNODE_PUBLICATIONS_QUERY,
  publication: HASHNODE_PUBLICATION_QUERY,
  publicationMembers: HASHNODE_PUBLICATION_MEMBERS_QUERY,
  publishPost: HASHNODE_PUBLISH_POST_MUTATION,
  createImageUploadURL: HASHNODE_CREATE_IMAGE_UPLOAD_URL_MUTATION,
  confirmImageUpload: HASHNODE_CONFIRM_IMAGE_UPLOAD_MUTATION,
};
