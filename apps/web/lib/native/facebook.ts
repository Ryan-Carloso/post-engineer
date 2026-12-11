import { TimeoutError } from '@/lib/errors';
import { absolutePermalink, FACEBOOK_API_VERSION } from '@/lib/facebook';
import { readMetaErrorCode } from '@/lib/meta-error-code';
import { redactCredentialFragments } from '@/lib/scrub';
import { withTimeout } from '@/lib/timeout';

export type NativeFailureCode = 'unsupported' | 'not_found' | 'unauthorized' | 'window' | 'rejected' | 'transient';
export type NativeResult<T> = { ok: true; value: T } | { ok: false; code: NativeFailureCode; message: string };
export type NativeStatus = 'scheduled' | 'published' | 'pending' | 'missing';

export type FacebookScheduleKind = 'video' | 'feed' | 'photo';
export type FacebookScheduledKind = 'video' | 'feed';

export interface FacebookScheduleParams {
  edge: 'videos' | 'feed';
  published: false;
  scheduled_publish_time: number;
}

export interface FacebookCallOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface FacebookScheduledRef {
  pageAccessToken: string;
  itemId: string;
}

export interface FacebookUpdateInput extends FacebookScheduledRef, FacebookCallOptions {
  kind: FacebookScheduledKind;
  publishAt: Date;
  now: Date;
  message: string;
}

export interface FacebookReadInput extends FacebookScheduledRef, FacebookCallOptions {
  kind: FacebookScheduledKind;
}

export interface FacebookScheduleTargetInput {
  kind: FacebookScheduleKind;
  publishAt: Date;
  now: Date;
}

export interface FacebookScheduledStatus {
  status: NativeStatus;
  url: string | null;
}

export interface FacebookDeleted {
  deleted: true;
}

export interface FacebookUpdated {
  publishAt: Date;
}

const GRAPH = `https://graph.facebook.com/${FACEBOOK_API_VERSION}`;
const GRAPH_VIDEO = `https://graph-video.facebook.com/${FACEBOOK_API_VERSION}`;
const REQUEST_TIMEOUT_MS = 15_000;
const MIN_LEAD_MS = 10 * 60 * 1000;
const FEED_MAX_LEAD_MS = 30 * 24 * 60 * 60 * 1000;
const VIDEO_MAX_LEAD_MONTHS = 6;
const VIDEO_FIELDS = 'status{video_status},published,permalink_url';
const FEED_FIELDS = 'is_published,permalink_url';
const UNAUTHORIZED_CODES = new Set([10, 102, 104, 190, 200]);
const OBJECT_GONE_CODE = 100;
const TRANSIENT_CODES = new Set([1, 2, 4, 17, 32, 341, 613]);

type JsonRecord = Record<string, unknown>;

interface GraphAnswer {
  status: number;
  body: JsonRecord | null;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function fail(code: NativeFailureCode, message: string): NativeResult<never> {
  return { ok: false, code, message };
}

function addMonths(from: Date, months: number): Date {
  const next = new Date(from.getTime());
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

function windowFailure(kind: FacebookScheduledKind): NativeResult<never> {
  const limit = kind === 'video' ? '6 months' : '30 days';
  return fail('window', `a Facebook ${kind} can be scheduled from 10 minutes to ${limit} ahead of now`);
}

function insideWindow(kind: FacebookScheduledKind, publishAt: Date, now: Date): boolean {
  const target = publishAt.getTime();
  const earliest = now.getTime() + MIN_LEAD_MS;
  const latest = kind === 'video'
    ? addMonths(now, VIDEO_MAX_LEAD_MONTHS).getTime()
    : now.getTime() + FEED_MAX_LEAD_MS;
  return target >= earliest && target <= latest;
}

function unixSeconds(at: Date): number {
  return Math.floor(at.getTime() / 1000);
}

export function facebookScheduleParams(input: FacebookScheduleTargetInput): NativeResult<FacebookScheduleParams> {
  if (input.kind === 'photo') {
    return fail('unsupported', 'the Facebook Graph API has no scheduled publish time for a photo');
  }
  if (!insideWindow(input.kind, input.publishAt, input.now)) return windowFailure(input.kind);
  return {
    ok: true,
    value: {
      edge: input.kind === 'video' ? 'videos' : 'feed',
      published: false,
      scheduled_publish_time: unixSeconds(input.publishAt),
    },
  };
}

export function facebookScheduleUrl(pageId: string, kind: FacebookScheduledKind): string {
  const page = encodeURIComponent(pageId);
  return kind === 'video' ? `${GRAPH_VIDEO}/${page}/videos` : `${GRAPH}/${page}/feed`;
}

function bearer(pageAccessToken: string): Record<string, string> {
  return { Authorization: `Bearer ${pageAccessToken}` };
}

function formPost(fields: Record<string, string>, pageAccessToken: string): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...bearer(pageAccessToken) },
    body: new URLSearchParams(fields).toString(),
  };
}

function transportMessage(error: unknown, callerSignal: AbortSignal | undefined): string {
  if (error instanceof TimeoutError) return 'the Facebook request timed out';
  if (error instanceof Error) {
    if (error.name !== 'AbortError') return redactCredentialFragments(error.message);
    return callerSignal?.aborted === true ? 'the Facebook request was aborted' : 'the Facebook request timed out';
  }
  return 'the Facebook request failed';
}

async function sendGraph(
  url: string,
  init: RequestInit,
  options: FacebookCallOptions,
): Promise<NativeResult<GraphAnswer>> {
  const abort = new AbortController();
  const signal = options.signal === undefined ? abort.signal : AbortSignal.any([options.signal, abort.signal]);
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await withTimeout(fetchImpl(url, { ...init, signal }), {
      timeoutMs: options.timeoutMs ?? REQUEST_TIMEOUT_MS,
      abortController: abort,
    });
    const parsed: unknown = await response.json().catch(() => null);
    return { ok: true, value: { status: response.status, body: isRecord(parsed) ? parsed : null } };
  } catch (error) {
    return fail('transient', transportMessage(error, options.signal));
  }
}

function failureMessage(status: number, body: JsonRecord | null): string {
  const error = body === null ? null : body.error;
  const message = isRecord(error) ? nonEmpty(error.message) : null;
  return redactCredentialFragments(message === null ? `Facebook answered with status ${status}` : message);
}

function faultFailure(status: number, body: JsonRecord | null): NativeResult<never> | null {
  const code = readMetaErrorCode(body);
  const message = failureMessage(status, body);
  const denied = status === 401 || status === 403 || (code !== undefined && UNAUTHORIZED_CODES.has(code));
  if (denied) return fail('unauthorized', message);
  const throttled = status === 429 || status >= 500 || (code !== undefined && TRANSIENT_CODES.has(code));
  if (throttled) return fail('transient', message);
  return null;
}

function gone(status: number, body: JsonRecord | null): boolean {
  return status === 404 || readMetaErrorCode(body) === OBJECT_GONE_CODE;
}

function accepted(status: number): boolean {
  return status >= 200 && status < 300;
}

export async function updateFacebookScheduled(
  input: FacebookUpdateInput,
): Promise<NativeResult<FacebookUpdated>> {
  if (!insideWindow(input.kind, input.publishAt, input.now)) return windowFailure(input.kind);
  const fields: Record<string, string> = { scheduled_publish_time: String(unixSeconds(input.publishAt)) };
  fields[input.kind === 'video' ? 'description' : 'message'] = input.message;
  const answer = await sendGraph(
    `${GRAPH}/${encodeURIComponent(input.itemId)}`,
    formPost(fields, input.pageAccessToken),
    input,
  );
  if (!answer.ok) return answer;
  const { status, body } = answer.value;
  if (accepted(status)) return { ok: true, value: { publishAt: input.publishAt } };
  const fault = faultFailure(status, body);
  if (fault !== null) return fault;
  const message = failureMessage(status, body);
  return status === 404 ? fail('not_found', message) : fail('unsupported', message);
}

export async function deleteFacebookScheduled(
  input: FacebookScheduledRef & FacebookCallOptions,
): Promise<NativeResult<FacebookDeleted>> {
  const answer = await sendGraph(
    `${GRAPH}/${encodeURIComponent(input.itemId)}`,
    { method: 'DELETE', headers: bearer(input.pageAccessToken) },
    input,
  );
  if (!answer.ok) return answer;
  const { status, body } = answer.value;
  if (accepted(status)) return { ok: true, value: { deleted: true } };
  const fault = faultFailure(status, body);
  if (fault !== null) return fault;
  const message = failureMessage(status, body);
  return gone(status, body) ? fail('not_found', message) : fail('unsupported', message);
}

function feedStatus(body: JsonRecord): NativeStatus {
  if (body.is_published === true) return 'published';
  if (body.is_published === false) return 'scheduled';
  return 'pending';
}

function videoStatus(body: JsonRecord): NativeStatus {
  if (body.published === false) return 'scheduled';
  if (body.published === true) return 'published';
  const status = body.status;
  const label = isRecord(status) ? nonEmpty(status.video_status) : null;
  if (label === 'ready') return 'published';
  if (label === 'processing' || label === 'uploading') return 'pending';
  return 'scheduled';
}

function statusOf(kind: FacebookScheduledKind, body: JsonRecord | null): NativeStatus {
  if (body === null) return 'pending';
  return kind === 'video' ? videoStatus(body) : feedStatus(body);
}

function permalinkOf(body: JsonRecord | null): string | null {
  const raw = body === null ? null : nonEmpty(body.permalink_url);
  return raw === null ? null : absolutePermalink(raw);
}

export async function readFacebookScheduledStatus(
  input: FacebookReadInput,
): Promise<NativeResult<FacebookScheduledStatus>> {
  const fields = input.kind === 'video' ? VIDEO_FIELDS : FEED_FIELDS;
  const query = new URLSearchParams({ fields }).toString();
  const answer = await sendGraph(
    `${GRAPH}/${encodeURIComponent(input.itemId)}?${query}`,
    { headers: bearer(input.pageAccessToken) },
    input,
  );
  if (!answer.ok) return answer;
  const { status, body } = answer.value;
  if (accepted(status)) return { ok: true, value: { status: statusOf(input.kind, body), url: permalinkOf(body) } };
  const fault = faultFailure(status, body);
  if (fault !== null) return fault;
  if (gone(status, body)) return { ok: true, value: { status: 'missing', url: null } };
  return fail('unsupported', failureMessage(status, body));
}
