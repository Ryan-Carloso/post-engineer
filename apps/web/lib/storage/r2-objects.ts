import 'server-only';

import { r2Config, r2ObjectUrl } from '@/lib/storage/r2';

const METADATA_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const UPLOAD_TIMEOUT_MS = 120_000;

class R2RequestError extends Error {
  constructor(operation: string, status: number) {
    super(`R2 ${operation} failed: HTTP ${status}`);
    this.name = 'R2RequestError';
  }
}

export class R2PreconditionFailedError extends Error {
  constructor(
    readonly operation: string,
    readonly status: number,
  ) {
    super(`R2 ${operation} failed: HTTP ${status}`);
    this.name = 'R2PreconditionFailedError';
  }
}

export interface R2TextObject {
  text: string;
  etag: string | null;
}

async function send(
  method: 'GET' | 'HEAD' | 'DELETE',
  key: string,
  timeoutMs: number,
  headers: Record<string, string> = {},
): Promise<Response> {
  const { client, bucketUrl } = r2Config();
  const request = await client.sign(r2ObjectUrl(bucketUrl, key), { method, headers });
  return fetch(request, { signal: AbortSignal.timeout(timeoutMs) });
}

export async function presignR2Put(key: string, contentType: string, ttlSeconds: number): Promise<string> {
  const { client, bucketUrl } = r2Config();
  const signed = await client.sign(`${r2ObjectUrl(bucketUrl, key)}?X-Amz-Expires=${ttlSeconds}`, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    aws: { signQuery: true, allHeaders: true },
  });
  return signed.url;
}

export async function headR2Object(key: string): Promise<{ sizeBytes: number } | null> {
  const response = await send('HEAD', key, METADATA_TIMEOUT_MS);
  if (response.status === 404) return null;
  const length = response.headers.get('content-length');
  if (!response.ok || length === null) throw new R2RequestError('head', response.status);
  return { sizeBytes: Number(length) };
}

export async function readR2ObjectStart(key: string, byteCount: number): Promise<Buffer | null> {
  const response = await send('GET', key, METADATA_TIMEOUT_MS, { Range: `bytes=0-${byteCount - 1}` });
  if (response.status === 404) return null;
  if (response.status !== 206) {
    await response.body?.cancel();
    throw new R2RequestError('ranged read', response.status);
  }
  return Buffer.from(await response.arrayBuffer());
}

export async function getR2Object(key: string): Promise<Response | null> {
  const response = await send('GET', key, DOWNLOAD_TIMEOUT_MS);
  if (response.status === 404) return null;
  if (!response.ok) {
    await response.body?.cancel();
    throw new R2RequestError('download', response.status);
  }
  return response;
}


export async function getR2ObjectText(key: string): Promise<R2TextObject | null> {
  const response = await getR2Object(key);
  if (response === null) return null;
  const etag = response.headers.get('etag');
  const text = await response.text();
  return { text, etag };
}

async function putR2ObjectWithCondition(
  key: string,
  body: Uint8Array,
  contentType: string,
  condition: { ifMatch?: string; ifNoneMatch?: string },
): Promise<{ etag: string | null }> {
  const { client, bucketUrl } = r2Config();
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'Content-Length': String(body.byteLength),
  };
  if (condition.ifMatch !== undefined) headers['If-Match'] = condition.ifMatch;
  if (condition.ifNoneMatch !== undefined) headers['If-None-Match'] = condition.ifNoneMatch;
  const request = await client.sign(r2ObjectUrl(bucketUrl, key), {
    method: 'PUT',
    body: new Uint8Array(body),
    headers,
  });
  const response = await fetch(request, { signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
  if (response.status === 412) {
    await response.body?.cancel();
    throw new R2PreconditionFailedError('conditional upload', response.status);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new R2RequestError('upload', response.status);
  }
  return { etag: response.headers.get('etag') };
}

export async function putR2ObjectIfAbsent(key: string, body: Uint8Array, contentType: string): Promise<{ etag: string | null }> {
  return putR2ObjectWithCondition(key, body, contentType, { ifNoneMatch: '*' });
}

export async function putR2ObjectIfMatch(
  key: string,
  body: Uint8Array,
  contentType: string,
  etag: string | null,
): Promise<{ etag: string | null }> {
  return putR2ObjectWithCondition(key, body, contentType, etag === null ? { ifNoneMatch: '*' } : { ifMatch: etag });
}

export async function putR2Object(key: string, body: Uint8Array, contentType: string): Promise<void> {
  const { client, bucketUrl } = r2Config();
  const request = await client.sign(r2ObjectUrl(bucketUrl, key), {
    method: 'PUT',
    body: new Uint8Array(body),
    headers: { 'Content-Type': contentType, 'Content-Length': String(body.byteLength) },
  });
  const response = await fetch(request, { signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) });
  if (!response.ok) throw new R2RequestError('upload', response.status);
}

export async function deleteR2Object(key: string): Promise<void> {
  const response = await send('DELETE', key, METADATA_TIMEOUT_MS);
  if (!response.ok && response.status !== 404) throw new R2RequestError('delete', response.status);
}
