import 'server-only';

import {
  API_TIMEOUT_MS,
  DEFAULT_MEDIA_POLL_INTERVAL_MS,
  DEFAULT_MEDIA_POLL_TIMEOUT_MS,
  MAX_JSON_BYTES,
  MAX_MEDIA_POLL_INTERVAL_MS,
  MastodonError,
  UPLOAD_TIMEOUT_MS,
  depsOf,
  isRecord,
  parseJsonBody,
  pinnedRequest,
  rejectHtmlSuccess,
  responseError,
  sleepWithSignal,
  stringField,
  throwIfAborted,
  type MastodonDeps,
  type MastodonPublishedStatus,
} from '@/lib/mastodon-core';

function filenameOf(name: string): string {
  const base = name.replace(/[^A-Za-z0-9._-]/g, '_');
  return base === '' || base === '.' || base === '..' ? 'media' : base;
}

const MIME_TYPE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*$/;

function contentTypeOf(value: string): string {
  const trimmed = value.trim();
  return MIME_TYPE_PATTERN.test(trimmed) ? trimmed : 'application/octet-stream';
}

export function multipartFileBody(
  boundary: string,
  file: { bytes: BlobPart; filename: string; contentType: string },
): Blob {
  const safeName = filenameOf(file.filename);
  const safeContentType = contentTypeOf(file.contentType);
  const head =
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${safeContentType}\r\n\r\n`;
  return new Blob([head, file.bytes, `\r\n--${boundary}--\r\n`]);
}

export interface UploadMastodonMediaInput {
  host: string;
  accessToken: string;
  bytes: BlobPart;
  filename: string;
  contentType: string;
}

export async function uploadMastodonMedia(
  input: UploadMastodonMediaInput,
  deps?: MastodonDeps,
): Promise<{ id: string }> {
  const boundary = `----postengineer${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`;
  const body = multipartFileBody(boundary, {
    bytes: input.bytes,
    filename: input.filename,
    contentType: input.contentType,
  });
  const response = await pinnedRequest(
    input.host,
    '/api/v2/media',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
      },
      body,
      timeoutMs: UPLOAD_TIMEOUT_MS,
      maxBytes: MAX_JSON_BYTES,
    },
    deps,
  );
  const bodyText = await response.text();
  if (!response.ok) throw responseError('/api/v2/media', response, bodyText);
  rejectHtmlSuccess('/api/v2/media', response, bodyText);
  const parsed = parseJsonBody(response, bodyText);
  if (!isRecord(parsed)) {
    throw new MastodonError('invalid_response', 'Mastodon returned an invalid media upload response.', 502);
  }
  const id = stringField(parsed, 'id');
  if (id === null) {
    throw new MastodonError('invalid_response', 'Mastodon returned no media id.', 502);
  }
  if (response.status === 200) return { id };
  if (response.status !== 202 && response.status !== 206) return { id };
  return await waitForMastodonMedia(input.host, input.accessToken, id, deps);
}

function mediaPollReady(response: Response, bodyText: string): boolean {
  if (response.status === 200) return true;
  if (response.status === 202 || response.status === 206) return false;
  const body = parseJsonBody(response, bodyText);
  return isRecord(body) && stringField(body, 'url') !== null;
}

async function waitForMastodonMedia(
  host: string,
  accessToken: string,
  mediaId: string,
  rawDeps: MastodonDeps | undefined,
): Promise<{ id: string }> {
  const deps = depsOf(rawDeps);
  const signal = deps.signal;
  const timeoutMs = rawDeps?.mediaPollTimeoutMs ?? DEFAULT_MEDIA_POLL_TIMEOUT_MS;
  let intervalMs = rawDeps?.mediaPollIntervalMs ?? DEFAULT_MEDIA_POLL_INTERVAL_MS;
  const startedAt = deps.now();
  for (;;) {
    throwIfAborted(signal);
    const response = await pinnedRequest(
      host,
      `/api/v1/media/${encodeURIComponent(mediaId)}`,
      {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        timeoutMs: API_TIMEOUT_MS,
        maxBytes: MAX_JSON_BYTES,
      },
      rawDeps,
    );
    throwIfAborted(signal);
    const bodyText = await response.text();
    throwIfAborted(signal);
    if (!response.ok) {
      if (response.status !== 404) {
        throw responseError(`/api/v1/media/${mediaId}`, response, bodyText);
      }
    } else {
      rejectHtmlSuccess(`/api/v1/media/${mediaId}`, response, bodyText);
      if (mediaPollReady(response, bodyText)) return { id: mediaId };
    }
    const remaining = timeoutMs - (deps.now() - startedAt);
    if (remaining <= 0) break;
    await sleepWithSignal(Math.min(intervalMs, remaining), deps.sleep, signal);
    throwIfAborted(signal);
    intervalMs = Math.min(intervalMs * 2, MAX_MEDIA_POLL_INTERVAL_MS);
  }
  throw new MastodonError(
    'media_processing_timeout',
    'Mastodon is still processing the uploaded media. The post will be retried.',
    504,
  );
}

export interface CreateMastodonStatusInput {
  host: string;
  accessToken: string;
  status: string;
  mediaIds?: readonly string[];
  idempotencyKey: string;
}

export async function createMastodonStatus(
  input: CreateMastodonStatusInput,
  deps?: MastodonDeps,
): Promise<MastodonPublishedStatus> {
  const payload: Record<string, unknown> = {
    status: input.status,
    visibility: 'public',
  };
  if (input.mediaIds !== undefined && input.mediaIds.length > 0) {
    payload.media_ids = [...input.mediaIds];
  }
  let response: Response;
  try {
    response = await pinnedRequest(
      input.host,
      '/api/v1/statuses',
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${input.accessToken}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': input.idempotencyKey,
        },
        body: JSON.stringify(payload),
        timeoutMs: API_TIMEOUT_MS,
        maxBytes: MAX_JSON_BYTES,
      },
      deps,
    );
  } catch (error) {
    if (error instanceof MastodonError && error.code === 'transient') {
      throw new MastodonError(
        'publish_unknown',
        'Mastodon did not confirm whether this post was created. Check your Mastodon account before trying again; retrying will reuse the same idempotency key.',
        error.timedOut ? 504 : 502,
      );
    }
    throw error;
  }
  const bodyText = await response.text();
  if (!response.ok) throw responseError('/api/v1/statuses', response, bodyText);
  rejectHtmlSuccess('/api/v1/statuses', response, bodyText);
  const body = parseJsonBody(response, bodyText);
  if (!isRecord(body)) {
    throw new MastodonError('publish_unknown', 'Mastodon returned an unreadable status response. Check your Mastodon account before retrying.', 502);
  }
  const id = stringField(body, 'id');
  if (id === null) {
    throw new MastodonError('publish_unknown', 'Mastodon returned a status without an id. Check your Mastodon account before retrying.', 502);
  }
  return {
    id,
    url: stringField(body, 'url'),
    uri: stringField(body, 'uri'),
  };
}

export async function fetchMastodonStatus(
  host: string,
  statusId: string,
  deps?: MastodonDeps,
): Promise<Record<string, unknown>> {
  const endpoint = '/api/v1/statuses/:id';
  const response = await pinnedRequest(
    host,
    `/api/v1/statuses/${encodeURIComponent(statusId)}`,
    { headers: { Accept: 'application/json' }, timeoutMs: API_TIMEOUT_MS, maxBytes: MAX_JSON_BYTES },
    deps,
  );
  const bodyText = await response.text();
  if (!response.ok) throw responseError(endpoint, response, bodyText);
  rejectHtmlSuccess(endpoint, response, bodyText);
  const body = parseJsonBody(response, bodyText);
  if (!isRecord(body)) throw new MastodonError('invalid_response', 'Mastodon returned an unreadable status.', 502);
  return body;
}
