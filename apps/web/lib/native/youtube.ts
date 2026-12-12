import { youtubeApiBase, youtubeUploadBase } from '@/lib/native/base-urls';
import { redactCredentialFragments } from '@/lib/scrub';
import { checkThumbnailBytes, type YoutubeThumbnail } from '@/lib/upload/youtube-thumbnail';
import type { NativeFailureCode, NativeResult, NativeStatus } from '@/lib/native/types';
import { youtubeInsertBody } from '@/lib/upload/resumable/youtube';
import type { YouTubeVideoMetadata } from '@/lib/youtube';

const VIDEOS_PATH = '/videos';
export const YOUTUBE_WATCH_URL = 'https://www.youtube.com/watch?v=';
const REQUEST_TIMEOUT_MS = 15_000;
const MESSAGE_MAX_CHARS = 200;
const UNSCHEDULED_MESSAGE = 'YouTube has no scheduled publish time for this video';
const INCOMPLETE_SNIPPET_MESSAGE = 'YouTube returned an incomplete snippet for this video';
const TRANSIENT_REASONS: readonly string[] = [
  'quotaExceeded',
  'rateLimitExceeded',
  'userRateLimitExceeded',
  'backendError',
  'internalError',
];
const CARRIED_STATUS_FIELDS: readonly string[] = [
  'license',
  'embeddable',
  'publicStatsViewable',
  'selfDeclaredMadeForKids',
  'madeForKids',
  'containsSyntheticMedia',
];


type JsonRecord = Record<string, unknown>;

function videosUrl(): string {
  return youtubeApiBase() + VIDEOS_PATH;
}

interface YoutubeCall {
  token: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

interface YoutubeTarget extends YoutubeCall {
  videoId: string;
}

export interface YoutubeThumbnailSet extends YoutubeTarget {
  thumbnail: YoutubeThumbnail;
}

export interface YoutubeScheduledUpdate extends YoutubeTarget {
  publishAt?: string;
  title?: string;
  description?: string;
  tags?: string[];
}

export interface YoutubeScheduledReading {
  status: NativeStatus;
  url: string | null;
  publishAt: string | null;
}

export interface YoutubeScheduleParams {
  metadata: YouTubeVideoMetadata;
  publishAt: string;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(body: JsonRecord, key: string): string | null {
  const value = body[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

function readRecord(body: JsonRecord, key: string): JsonRecord | null {
  const value = body[key];
  return isRecord(value) ? value : null;
}

function readStrings(body: JsonRecord, key: string): string[] | null {
  const value = body[key];
  if (!Array.isArray(value)) return null;
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function message(text: string): string {
  return redactCredentialFragments(text).slice(0, MESSAGE_MAX_CHARS);
}

function fail<T>(code: NativeFailureCode, text: string): NativeResult<T> {
  return { ok: false, code, message: message(text) };
}

function errorOf(body: JsonRecord | null): JsonRecord | null {
  return body === null ? null : readRecord(body, 'error');
}

function reasonOf(body: JsonRecord | null): string | null {
  const error = errorOf(body);
  if (error === null) return null;
  const details = error.errors;
  if (Array.isArray(details)) {
    for (const entry of details) {
      const reason = isRecord(entry) ? readString(entry, 'reason') : null;
      if (reason !== null) return reason;
    }
  }
  return readString(error, 'reason');
}

function describeBody(body: JsonRecord | null, status: number): string {
  const error = errorOf(body);
  const detail = error === null ? null : readString(error, 'message');
  const reason = reasonOf(body);
  const parts = [detail, reason].filter((part): part is string => part !== null);
  const suffix = parts.length === 0 ? '' : ': ' + parts.join(': ');
  return 'HTTP ' + String(status) + suffix;
}

function mentionsPublishAt(body: JsonRecord | null): boolean {
  const error = errorOf(body);
  const detail = error === null ? null : readString(error, 'message');
  const parts = [reasonOf(body), detail].filter((part): part is string => part !== null);
  return parts.some((part) => part.toLowerCase().includes('publishat'));
}

function classifyStatus(status: number, body: JsonRecord | null): NativeFailureCode {
  if (status === 404) return 'not_found';
  if (status === 401) return 'unauthorized';
  if (status === 403) {
    const reason = reasonOf(body);
    return reason !== null && TRANSIENT_REASONS.includes(reason) ? 'transient' : 'unauthorized';
  }
  if (status === 408 || status === 429 || status >= 500) return 'transient';
  if (status === 400 && mentionsPublishAt(body)) return 'window';
  return 'rejected';
}

function boundedSignal(external: AbortSignal | undefined): AbortSignal {
  const deadline = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return external === undefined ? deadline : AbortSignal.any([external, deadline]);
}

function describeThrown(error: unknown): string {
  if (!(error instanceof Error)) return 'YouTube request failed';
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return 'YouTube request was aborted or timed out';
  return error.message === '' ? error.name : error.message;
}

async function jsonOrNull(response: Response): Promise<JsonRecord | null> {
  const parsed: unknown = await response.json().catch(() => null);
  return isRecord(parsed) ? parsed : null;
}

async function request(
  call: YoutubeCall,
  url: string,
  init: RequestInit,
  extraHeaders: Record<string, string> = {},
): Promise<NativeResult<Response>> {
  const headers = { Authorization: 'Bearer ' + call.token, ...extraHeaders };
  let response: Response;
  try {
    response = await (call.fetchImpl ?? fetch)(url, { ...init, headers, signal: boundedSignal(call.signal) });
  } catch (error) {
    return fail('transient', describeThrown(error));
  }
  if (response.ok) return { ok: true, value: response };
  const body = await jsonOrNull(response);
  return fail(
    classifyStatus(response.status, body),
    'YouTube refused the request (' + describeBody(body, response.status) + ')',
  );
}

async function objectBody(response: Response): Promise<NativeResult<JsonRecord>> {
  const body = await jsonOrNull(response);
  if (body === null) return fail('transient', 'YouTube returned a body that is not JSON');
  return { ok: true, value: body };
}

async function listVideo(call: YoutubeCall, videoId: string, part: string): Promise<NativeResult<JsonRecord[]>> {
  const url = videosUrl() + '?part=' + encodeURIComponent(part) + '&id=' + encodeURIComponent(videoId);
  const response = await request(call, url, { method: 'GET' });
  if (!response.ok) return response;
  const body = await objectBody(response.value);
  if (!body.ok) return body;
  const items = body.value.items;
  if (!Array.isArray(items)) return fail('transient', 'YouTube returned no video list');
  return { ok: true, value: items.filter(isRecord) };
}

function carriedStatus(status: JsonRecord | null): JsonRecord {
  const carried: JsonRecord = {};
  if (status === null) return carried;
  for (const key of CARRIED_STATUS_FIELDS) {
    if (key in status) carried[key] = status[key];
  }
  return carried;
}

function isoTime(value: string): string | null {
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : new Date(at).toISOString();
}

function windowTime(publishAt: string): NativeResult<string> {
  const iso = isoTime(publishAt);
  if (iso === null) return fail('window', 'YouTube cannot schedule a video at "' + publishAt + '": the date is invalid');
  if (Date.parse(iso) <= Date.now()) return fail('window', 'YouTube only accepts a publish time in the future');
  return { ok: true, value: iso };
}

function snippetFields(current: JsonRecord, update: YoutubeScheduledUpdate): NativeResult<JsonRecord> {
  const title = update.title ?? readString(current, 'title');
  const description = update.description ?? readString(current, 'description');
  const categoryId = readString(current, 'categoryId');
  if (title === null || description === null || categoryId === null) {
    return fail('rejected', INCOMPLETE_SNIPPET_MESSAGE);
  }
  const tags = update.tags ?? readStrings(current, 'tags');
  const base = { title, description, categoryId };
  return { ok: true, value: tags === null ? base : { ...base, tags } };
}

function updateBody(videoId: string, fields: JsonRecord, status: JsonRecord | null, publishAt: string): JsonRecord {
  return {
    id: videoId,
    snippet: fields,
    status: { ...carriedStatus(status), privacyStatus: 'private', publishAt },
  };
}

export function buildYoutubeScheduleParams(input: {
  publishAt: string | Date;
  metadata: YouTubeVideoMetadata;
}): NativeResult<YoutubeScheduleParams> {
  const requested = typeof input.publishAt === 'string' ? input.publishAt : input.publishAt.toISOString();
  const window = windowTime(requested);
  if (!window.ok) return window;
  return {
    ok: true,
    value: { metadata: youtubeInsertBody(input.metadata, window.value), publishAt: window.value },
  };
}

export async function updateYoutubeScheduled(
  input: YoutubeScheduledUpdate,
): Promise<NativeResult<{ publishAt: string }>> {
  const items = await listVideo(input, input.videoId, 'snippet,status');
  if (!items.ok) return items;
  const video = items.value[0];
  if (video === undefined) return fail('not_found', 'YouTube has no video ' + input.videoId);
  const snippet = readRecord(video, 'snippet');
  if (snippet === null) return fail('transient', INCOMPLETE_SNIPPET_MESSAGE);
  const status = readRecord(video, 'status');
  const requested = input.publishAt ?? (status === null ? null : readString(status, 'publishAt'));
  if (requested === null) return fail('rejected', UNSCHEDULED_MESSAGE);
  const window = windowTime(requested);
  if (!window.ok) return window;
  const fields = snippetFields(snippet, input);
  if (!fields.ok) return fields;
  const response = await request(
    input,
    videosUrl() + '?part=snippet,status',
    {
      method: 'PUT',
      body: JSON.stringify(updateBody(input.videoId, fields.value, status, window.value)),
    },
    { 'Content-Type': 'application/json; charset=UTF-8' },
  );
  if (!response.ok) return response;
  return { ok: true, value: { publishAt: window.value } };
}

export async function setYoutubeScheduledThumbnail(
  input: YoutubeThumbnailSet,
): Promise<NativeResult<{ videoId: string }>> {
  const checked = checkThumbnailBytes(input.thumbnail.buffer, input.thumbnail.contentType);
  if (!checked.ok) return fail('rejected', checked.error);
  const url = youtubeUploadBase() + '/thumbnails/set?videoId=' + encodeURIComponent(input.videoId);
  const response = await request(
    input,
    url,
    { method: 'POST', body: new Uint8Array(checked.value.buffer) },
    { 'Content-Type': checked.value.contentType },
  );
  if (!response.ok) return response;
  return { ok: true, value: { videoId: input.videoId } };
}

export async function deleteYoutubeScheduled(input: YoutubeTarget): Promise<NativeResult<{ videoId: string }>> {
  const url = videosUrl() + '?id=' + encodeURIComponent(input.videoId);
  const response = await request(input, url, { method: 'DELETE' });
  if (!response.ok) return response;
  return { ok: true, value: { videoId: input.videoId } };
}

export async function readYoutubeScheduledStatus(
  input: YoutubeTarget,
): Promise<NativeResult<YoutubeScheduledReading>> {
  const items = await listVideo(input, input.videoId, 'status');
  if (!items.ok) return items;
  const video = items.value[0];
  if (video === undefined) return { ok: true, value: { status: 'missing', url: null, publishAt: null } };
  const status = readRecord(video, 'status');
  if (status === null) return fail('transient', 'YouTube returned no status for the video');
  const publishAt = readString(status, 'publishAt');
  const privacy = readString(status, 'privacyStatus');
  if (privacy === 'public' || privacy === 'unlisted') {
    return { ok: true, value: { status: 'published', url: YOUTUBE_WATCH_URL + input.videoId, publishAt } };
  }
  const waiting = publishAt !== null && Date.parse(publishAt) > Date.now();
  return { ok: true, value: { status: waiting ? 'scheduled' : 'pending', url: null, publishAt } };
}
