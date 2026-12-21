import { HashnodeError, TimeoutError } from '@/lib/errors';
import { outboundFetch } from '@/lib/outbound-fetch';
import { scrubErrorText } from '@/lib/scrub-error-text';
import { HASHNODE_GRAPHQL_ENDPOINT, type GraphqlIssue, type HashnodeRequestOptions, type UnknownRecord } from '@/lib/hashnode-queries';

const HASHNODE_GRAPHQL_TIMEOUT_MS = 30_000;
const HASHNODE_DETAIL_MAX_CHARS = 500;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function recordOf(value: unknown): UnknownRecord | null {
  return isRecord(value) ? value : null;
}

export function stringOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function booleanOf(value: unknown): boolean | null {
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

export function scrubDetail(text: string, pat?: string): string {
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

export function hashNodeError(
  code: HashnodeError['code'],
  status: number,
  options: { detail?: string; retryAfterSeconds?: number } = {},
): HashnodeError {
  return new HashnodeError(code, hashnodeMessage(code), status, options);
}

export function requireHashnodePat(pat: string): string {
  const cleaned = pat.trim();
  if (cleaned === '') {
    throw new HashnodeError('unauthorized', 'Hashnode Personal Access Token is required.', 401);
  }
  return cleaned;
}

export function requireHashnodePublicationId(value: string): string {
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

export function requestOverridesOf(overrides: HashnodeRequestOverrides): HashnodeRequestOverrides {
  return {
    ...(overrides.signal === undefined ? {} : { signal: overrides.signal }),
    ...(overrides.fetchImpl === undefined ? {} : { fetchImpl: overrides.fetchImpl }),
    ...(overrides.timeoutMs === undefined ? {} : { timeoutMs: overrides.timeoutMs }),
  };
}

export function requestOptionsOf(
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

export function retryAfterSecondsOf(response: Response): number | undefined {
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

export async function sendRequest(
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

export function thrownRequestError(error: unknown, options: HashnodeRequestOptions): HashnodeError {
  const code: HashnodeError['code'] = options.operation === 'publish' ? 'publish_unknown' : 'transient';
  if (isTimeoutOrAbort(error)) {
    return hashNodeError(code, 504, {
      detail: scrubDetail(error instanceof Error ? error.message : 'request timed out', options.pat),
    });
  }
  const detail = error instanceof Error ? error.message : 'network request failed';
  return hashNodeError(code, 503, { detail: scrubDetail(detail, options.pat) });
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
  operation: HashnodeRequestOptions['operation'],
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
    bodyHasPro === false &&
    (hasCode('UNAUTHENTICATED') ||
      combinedText.match(/UNAUTHENTICATED|not authenticated|invalid personal access token|invalid token/i) !== null)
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
  const payloadErrorCode = operation === 'publish' ? 'publish_unknown' : 'api_error';
  if (hasCode('REDIRECT') || body === undefined) {
    return hashNodeError(payloadErrorCode, status, options);
  }
  if (status < 200 || status >= 300) {
    return classifyHttpFailure(status, rawBody, pat, retryAfterSeconds, operation);
  }
  return hashNodeError(payloadErrorCode, status, options);
}

function classifyHttpFailure(
  status: number,
  rawBody: string,
  pat: string | undefined,
  retryAfterSeconds: number | undefined,
  operation: HashnodeRequestOptions['operation'],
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
  if (status === 408 || status >= 500) {
    return hashNodeError(operation === 'publish' ? 'publish_unknown' : 'transient', status, options);
  }
  if (status === 400) return hashNodeError('content_rejected', status, options);
  return hashNodeError(operation === 'publish' ? 'publish_unknown' : 'api_error', status, options);
}

export function isRedirectResponse(response: Response): boolean {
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
  operation: HashnodeRequestOptions['operation'],
): void {
  const issues = graphqlIssuesOf(body);
  if (issues.length === 0) return;
  const classified = classifyIssues(issues, rawBody, parsed, status, pat, retryAfterSeconds, operation);
  if (classified !== null) throw classified;
}

function throwHttpFailureWithBody(
  status: number,
  rawBody: string,
  pat: string | undefined,
  retryAfterSeconds: number | undefined,
  operation: HashnodeRequestOptions['operation'],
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
  throw classifyHttpFailure(status, rawBody, pat, retryAfterSeconds, operation);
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
    throw hashNodeError(graphqlPayloadErrorCode(options), status, { detail });
  }
  const data = recordOf(body.data);
  if (data === null) {
    throw hashNodeError(graphqlPayloadErrorCode(options), status, { detail });
  }
  return data;
}

export async function hashnodeGraphql(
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
  throwClassifiedIssues(body, rawBody, parsed, response.status, options.pat, retryAfterSeconds, options.operation);
  if (!response.ok) {
    throwHttpFailureWithBody(response.status, rawBody, options.pat, retryAfterSeconds, options.operation);
  }
  return requireGraphqlData(body, rawBody, options, response.status);
}
