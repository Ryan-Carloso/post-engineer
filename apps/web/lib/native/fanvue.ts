import {
  FANVUE_API_BASE,
  FANVUE_API_VERSION,
  bearer,
  isRecord,
  jsonBearer,
  readOptionalBoolean,
  readOptionalString,
  type JsonRecord,
} from '@/lib/fanvue-http';
import { FANVUE_POST_TEXT_MAX_LENGTH } from '@/lib/fanvue-posts';

export type NativeFailureCode =
  | 'unsupported'
  | 'not_found'
  | 'unauthorized'
  | 'window'
  | 'rejected'
  | 'transient';

export type NativeResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: NativeFailureCode; message: string };

export type NativeStatus = 'scheduled' | 'published' | 'pending' | 'missing';

export const FANVUE_NATIVE_TIMEOUT_MS = 15_000;
export const FANVUE_SCHEDULE_MIN_LEAD_MS = 10 * 60_000;
export const FANVUE_SCHEDULE_MAX_LEAD_MS = 365 * 24 * 60 * 60_000;

type PublishAtInput = Date | string;

export interface FanvueScheduleFieldsInput {
  publishAt: PublishAtInput;
  now?: Date;
}

export interface FanvueScheduleFields {
  publishAt: string;
}

export interface FanvueScheduledRef {
  token: string;
  postUuid: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface FanvueScheduledUpdateInput extends FanvueScheduledRef {
  publishAt?: PublishAtInput | null;
  text?: string;
  price?: number;
  audience?: string;
  mediaUuids?: string[];
  now?: Date;
}

export interface FanvueScheduledUpdate {
  postUuid: string;
  fields: string[];
}

export interface FanvueScheduledDeletion {
  postUuid: string;
}

export interface FanvueScheduledStatus {
  status: NativeStatus;
  publishAt: string | null;
  publicUrl: string | null;
}

export interface FanvueScheduledStatusInput extends FanvueScheduledRef {
  now?: Date;
}

interface PreparedUpdate {
  body: JsonRecord;
  fields: string[];
}

type FanvueReply =
  | { kind: 'reply'; ok: boolean; status: number; body: JsonRecord | null }
  | { kind: 'failure'; code: NativeFailureCode; message: string };

interface FanvueRequest {
  token: string;
  path: string;
  method: 'GET' | 'PATCH' | 'DELETE';
  body?: JsonRecord;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

const UNAUTHORIZED_STATUSES = new Set([401, 403]);
const TRANSIENT_STATUSES = new Set([408, 425, 429]);
const UNSUPPORTED_STATUSES = new Set([405, 501]);
const SCHEDULED_DELETE_REFUSED = /schedul/i;
const PUBLIC_URL_FIELDS = ['url', 'postUrl', 'permalink'] as const;

function failure<T>(code: NativeFailureCode, message: string): NativeResult<T> {
  return { ok: false, code, message };
}

function toDate(value: PublishAtInput): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isBlank(value: string): boolean {
  return value.trim() === '';
}

export function fanvueScheduleFields(
  input: FanvueScheduleFieldsInput,
): NativeResult<FanvueScheduleFields> {
  const publishAt = toDate(input.publishAt);
  if (publishAt === null) {
    return failure('rejected', 'fanvue publishAt is not a valid date');
  }
  const now = input.now ?? new Date();
  const leadMs = publishAt.getTime() - now.getTime();
  if (leadMs < FANVUE_SCHEDULE_MIN_LEAD_MS) {
    return failure(
      'window',
      `fanvue needs the publish time at least ${FANVUE_SCHEDULE_MIN_LEAD_MS / 60_000} minutes ahead`,
    );
  }
  if (leadMs > FANVUE_SCHEDULE_MAX_LEAD_MS) {
    return failure('window', 'fanvue schedules a post at most 1 year ahead');
  }
  return { ok: true, value: { publishAt: publishAt.toISOString() } };
}

function publishAtPart(value: PublishAtInput | null | undefined, now: Date): NativeResult<JsonRecord> {
  if (value === null) {
    return failure(
      'unsupported',
      'fanvue cannot clear a schedule: publishAt null makes the network publish at once',
    );
  }
  if (value === undefined) return { ok: true, value: {} };
  const scheduled = fanvueScheduleFields({ publishAt: value, now });
  if (!scheduled.ok) return scheduled;
  return { ok: true, value: { publishAt: scheduled.value.publishAt } };
}

function textPart(value: string | undefined): NativeResult<JsonRecord> {
  if (value === undefined) return { ok: true, value: {} };
  if (isBlank(value)) return failure('rejected', 'fanvue text is empty');
  if (value.length > FANVUE_POST_TEXT_MAX_LENGTH) {
    return failure('rejected', `fanvue text exceeds ${FANVUE_POST_TEXT_MAX_LENGTH} characters`);
  }
  return { ok: true, value: { text: value } };
}

function pricePart(value: number | undefined): NativeResult<JsonRecord> {
  if (value === undefined) return { ok: true, value: {} };
  if (!Number.isFinite(value) || value < 0) {
    return failure('rejected', 'fanvue price must be a non-negative amount');
  }
  return { ok: true, value: { price: value } };
}

function audiencePart(value: string | undefined): NativeResult<JsonRecord> {
  if (value === undefined) return { ok: true, value: {} };
  if (isBlank(value)) return failure('rejected', 'fanvue audience is empty');
  return { ok: true, value: { audience: value } };
}

function mediaPart(value: string[] | undefined): NativeResult<JsonRecord> {
  if (value === undefined) return { ok: true, value: {} };
  if (value.length === 0) return failure('rejected', 'fanvue mediaUuids is empty');
  if (value.some(isBlank)) return failure('rejected', 'fanvue mediaUuids carries an empty uuid');
  return { ok: true, value: { mediaUuids: value } };
}

function preparedUpdateParts(
  input: FanvueScheduledUpdateInput,
  now: Date,
): NativeResult<JsonRecord>[] {
  return [
    publishAtPart(input.publishAt, now),
    textPart(input.text),
    pricePart(input.price),
    audiencePart(input.audience),
    mediaPart(input.mediaUuids),
  ];
}

function prepareUpdate(
  input: FanvueScheduledUpdateInput,
  now: Date,
): NativeResult<PreparedUpdate> {
  const parts = preparedUpdateParts(input, now);
  const failed = parts.find((part) => !part.ok);
  if (failed !== undefined && !failed.ok) return failed;
  const body = Object.assign({}, ...parts.flatMap((part) => (part.ok ? [part.value] : [])));
  const fields = Object.keys(body);
  if (fields.length === 0) {
    return failure('rejected', 'fanvue post update carries no changed field');
  }
  return { ok: true, value: { body, fields } };
}

function messageOf(body: JsonRecord | null, status: number): string {
  const detail =
    body === null
      ? null
      : (readOptionalString(body, 'message') ??
        readOptionalString(body, 'error_description') ??
        readOptionalString(body, 'error'));
  return detail === null
    ? `fanvue answered status ${status}`
    : `fanvue answered status ${status}: ${detail}`;
}

function codeForStatus(status: number, missing: NativeFailureCode): NativeFailureCode {
  if (status === 404) return missing;
  if (UNAUTHORIZED_STATUSES.has(status)) return 'unauthorized';
  if (UNSUPPORTED_STATUSES.has(status)) return 'unsupported';
  if (status >= 500 || TRANSIENT_STATUSES.has(status)) return 'transient';
  return 'rejected';
}

function requestHeaders(token: string, hasBody: boolean): Record<string, string> {
  const auth = hasBody ? jsonBearer(token) : bearer(token);
  return {
    'X-Fanvue-API-Version': FANVUE_API_VERSION,
    ...(auth.headers as Record<string, string>),
  };
}

async function readJsonBody(response: Response): Promise<JsonRecord | null> {
  const text = await response.text().catch(() => '');
  if (text === '') return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function networkMessage(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError') return 'fanvue request timed out';
    if (error.name === 'AbortError') return 'fanvue request aborted';
    return `fanvue request failed: ${error.name}`;
  }
  return 'fanvue request failed';
}

function requestSignal(callerSignal: AbortSignal | undefined): AbortSignal {
  const deadline = AbortSignal.timeout(FANVUE_NATIVE_TIMEOUT_MS);
  return callerSignal === undefined ? deadline : AbortSignal.any([callerSignal, deadline]);
}

async function sendFanvueRequest(request: FanvueRequest): Promise<FanvueReply> {
  const fetchImpl = request.fetchImpl ?? fetch;
  try {
    const response = await fetchImpl(`${FANVUE_API_BASE}${request.path}`, {
      method: request.method,
      headers: requestHeaders(request.token, request.body !== undefined),
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      signal: requestSignal(request.signal),
    });
    return { kind: 'reply', ok: response.ok, status: response.status, body: await readJsonBody(response) };
  } catch (error) {
    return { kind: 'failure', code: 'transient', message: networkMessage(error) };
  }
}

function postPath(postUuid: string): string {
  return `/posts/${encodeURIComponent(postUuid)}`;
}

function missingStatus(): FanvueScheduledStatus {
  return { status: 'missing', publishAt: null, publicUrl: null };
}

function publicUrlOf(body: JsonRecord): string | null {
  for (const field of PUBLIC_URL_FIELDS) {
    const url = readOptionalString(body, field);
    if (url !== null) return url;
  }
  return null;
}

function fanvueVisible(body: JsonRecord): boolean {
  const visible = readOptionalBoolean(body, 'isVisible');
  if (visible !== null) return visible;
  const hidden = readOptionalBoolean(body, 'hidden');
  if (hidden !== null) return !hidden;
  return true;
}

function fanvuePostDeleted(body: JsonRecord): boolean {
  if (readOptionalBoolean(body, 'isDeleted') === true) return true;
  return readOptionalString(body, 'deletedAt') !== null;
}

function publishedOrPending(
  visible: boolean,
  publishAt: string | null,
  publicUrl: string | null,
): FanvueScheduledStatus {
  if (visible) return { status: 'published', publishAt, publicUrl };
  return { status: 'pending', publishAt, publicUrl: null };
}

export function fanvueScheduledStatusOf(body: JsonRecord, now: Date): FanvueScheduledStatus {
  if (fanvuePostDeleted(body)) return missingStatus();
  const publishAt = readOptionalString(body, 'publishAt');
  const publicUrl = publicUrlOf(body);
  if (publishAt === null) return publishedOrPending(fanvueVisible(body), null, publicUrl);
  const scheduledFor = toDate(publishAt);
  if (scheduledFor === null) return { status: 'pending', publishAt, publicUrl: null };
  if (scheduledFor.getTime() > now.getTime()) {
    return { status: 'scheduled', publishAt, publicUrl: null };
  }
  return publishedOrPending(fanvueVisible(body), publishAt, publicUrl);
}

export async function updateFanvueScheduled(
  input: FanvueScheduledUpdateInput,
): Promise<NativeResult<FanvueScheduledUpdate>> {
  const postUuid = input.postUuid.trim();
  if (postUuid === '') return failure('rejected', 'fanvue postUuid is required');
  const prepared = prepareUpdate(input, input.now ?? new Date());
  if (!prepared.ok) return prepared;
  const reply = await sendFanvueRequest({
    token: input.token,
    path: postPath(postUuid),
    method: 'PATCH',
    body: prepared.value.body,
    signal: input.signal,
    fetchImpl: input.fetchImpl,
  });
  if (reply.kind === 'failure') return failure(reply.code, reply.message);
  if (!reply.ok) {
    return failure(codeForStatus(reply.status, 'not_found'), messageOf(reply.body, reply.status));
  }
  return { ok: true, value: { postUuid, fields: prepared.value.fields } };
}

export async function deleteFanvueScheduled(
  input: FanvueScheduledRef,
): Promise<NativeResult<FanvueScheduledDeletion>> {
  const postUuid = input.postUuid.trim();
  if (postUuid === '') return failure('rejected', 'fanvue postUuid is required');
  const reply = await sendFanvueRequest({
    token: input.token,
    path: postPath(postUuid),
    method: 'DELETE',
    signal: input.signal,
    fetchImpl: input.fetchImpl,
  });
  if (reply.kind === 'failure') return failure(reply.code, reply.message);
  if (reply.ok) return { ok: true, value: { postUuid } };
  const code = codeForStatus(reply.status, 'not_found');
  const message = messageOf(reply.body, reply.status);
  if (code === 'rejected' && SCHEDULED_DELETE_REFUSED.test(message)) {
    return failure('unsupported', message);
  }
  return failure(code, message);
}

export async function readFanvueScheduledStatus(
  input: FanvueScheduledStatusInput,
): Promise<NativeResult<FanvueScheduledStatus>> {
  const postUuid = input.postUuid.trim();
  if (postUuid === '') return failure('rejected', 'fanvue postUuid is required');
  const reply = await sendFanvueRequest({
    token: input.token,
    path: postPath(postUuid),
    method: 'GET',
    signal: input.signal,
    fetchImpl: input.fetchImpl,
  });
  if (reply.kind === 'failure') return failure(reply.code, reply.message);
  if (reply.status === 404) return { ok: true, value: missingStatus() };
  if (!reply.ok) {
    return failure(codeForStatus(reply.status, 'not_found'), messageOf(reply.body, reply.status));
  }
  if (reply.body === null) {
    return failure('transient', 'fanvue post status answered without a body');
  }
  return { ok: true, value: fanvueScheduledStatusOf(reply.body, input.now ?? new Date()) };
}
