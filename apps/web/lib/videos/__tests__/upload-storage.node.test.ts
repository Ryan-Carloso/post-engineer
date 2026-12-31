import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));

import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import { readToMediaFile } from '@/lib/storage/media-file';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { createVideoUploadStorage, signStoredObjectReadUrl, signVideoUploadReadUrl } from '@/lib/videos/upload-storage';

const BUCKET_URL = 'https://acct123.r2.cloudflarestorage.com/videos';
const KEY = 'user-1/direct-uploads/upload-1.mp4';
const MP4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2, 3, 4, 5, 6]);

interface Sent {
  method: string;
  url: string;
  range: string | null;
}

function stubR2(respond: (sent: Sent) => Response): Sent[] {
  const calls: Sent[] = [];
  vi.stubGlobal('fetch', async (input: Request) => {
    const sent = { method: input.method, url: input.url, range: input.headers.get('range') };
    calls.push(sent);
    return respond(sent);
  });
  return calls;
}

function objectStore(bytes: Uint8Array<ArrayBuffer>) {
  return (sent: Sent): Response => {
    if (sent.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-length': String(bytes.length) } });
    if (sent.range !== null) return new Response(bytes.slice(0, 16), { status: 206 });
    return new Response(bytes, { status: 200, headers: { 'content-length': String(bytes.length) } });
  };
}

const absent = (): Response => new Response(null, { status: 404 });

const LEGACY_URL = 'https://legacy.test/signed';

function stubLegacyObject(respond: (sent: Sent) => Response): Sent[] {
  const calls: Sent[] = [];
  vi.stubGlobal('fetch', async (input: Request | string, init?: RequestInit) => {
    const request = new Request(input, init);
    const sent = { method: request.method, url: request.url, range: request.headers.get('range') };
    if (sent.url !== LEGACY_URL) return absent();
    calls.push(sent);
    return respond(sent);
  });
  return calls;
}

function legacyClient(options: { error?: { message: string; status?: number }; removeError?: { message: string } } = {}) {
  const bucket = {
    createSignedUrl: vi.fn(async () =>
      options.error === undefined
        ? { data: { signedUrl: LEGACY_URL }, error: null }
        : { data: null, error: options.error },
    ),
    remove: vi.fn(async () => ({ error: options.removeError ?? null })),
  };
  const from = vi.fn(() => bucket);
  const client = { storage: { from } } as unknown as SupabaseClient;
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  return { client, bucket, from };
}

const NOT_FOUND = { message: 'Object not found' };

let scratch = '';

beforeEach(() => {
  vi.clearAllMocks();
  scratch = mkdtempSync(join(tmpdir(), 'upload-storage-test-'));
  vi.stubEnv('TMPDIR', scratch);
  vi.stubEnv('R2_ACCOUNT_ID', 'acct123');
  vi.stubEnv('R2_ACCESS_KEY_ID', 'AKIDEXAMPLE');
  vi.stubEnv('R2_SECRET_ACCESS_KEY', 'secret-example');
});

afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('createSignedUploadUrl', () => {
  it('presigns an R2 PUT for 15 minutes with the content type inside the signature', async () => {
    const { signedUrl, token } = await createVideoUploadStorage().createSignedUploadUrl(KEY, 'video/mp4', 15 * 60 * 1000);
    const url = new URL(signedUrl);
    expect(`${url.origin}${url.pathname}`).toBe(`${BUCKET_URL}/${KEY}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host');
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.get('X-Amz-Signature')).toBe(token);
    expect(signedUrl).not.toContain('secret-example');
  });

  it('answers 503 STORAGE_NOT_CONFIGURED when an R2 variable is missing', async () => {
    vi.stubEnv('R2_SECRET_ACCESS_KEY', '');
    await expect(createVideoUploadStorage().createSignedUploadUrl(KEY, 'video/mp4', 15 * 60 * 1000)).rejects.toMatchObject({
      status: 503,
      code: 'STORAGE_NOT_CONFIGURED',
    });
  });
});

describe('inspect', () => {
  it('reads the size with HEAD and only the first bytes with a ranged GET', async () => {
    const calls = stubR2(objectStore(MP4));
    legacyClient();
    const facts = await createVideoUploadStorage().inspect(KEY);
    expect(facts?.sizeBytes).toBe(MP4.length);
    expect(facts?.header.equals(Buffer.from(MP4.slice(0, 16)))).toBe(true);
    expect(calls.map((call) => [call.method, call.range])).toEqual([['HEAD', null], ['GET', 'bytes=0-15']]);
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it('does not issue a ranged read for an empty object', async () => {
    const calls = stubR2(() => new Response(null, { status: 200, headers: { 'content-length': '0' } }));
    await expect(createVideoUploadStorage().inspect(KEY)).resolves.toMatchObject({ sizeBytes: 0 });
    expect(calls).toHaveLength(1);
  });

  it('falls back to the legacy Supabase bucket for an object R2 does not have', async () => {
    const calls = stubLegacyObject(objectStore(MP4));
    const { from } = legacyClient();
    await expect(createVideoUploadStorage().inspect(KEY)).resolves.toMatchObject({ sizeBytes: MP4.length });
    expect(from).toHaveBeenCalledWith('videos');
    expect(calls.map((call) => [call.method, call.range])).toEqual([['HEAD', null], ['GET', 'bytes=0-15']]);
  });

  it('returns null when neither store has the object', async () => {
    stubR2(absent);
    legacyClient({ error: NOT_FOUND });
    await expect(createVideoUploadStorage().inspect(KEY)).resolves.toBeNull();
  });

  it.each([403, 500])('reports a retryable 502, never a missing file, when R2 answers %i', async (status) => {
    stubR2(() => new Response(null, { status }));
    legacyClient();
    await expect(createVideoUploadStorage().inspect(KEY)).rejects.toMatchObject({ status: 502, code: 'VIDEO_UPLOAD_STORAGE_FAILED' });
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith('[video-upload-storage] storage request failed', expect.any(Error));
  });

  it('reports a 502 when the legacy bucket itself fails', async () => {
    stubR2(absent);
    legacyClient({ error: { message: 'pool exhausted', status: 503 } });
    await expect(createVideoUploadStorage().inspect(KEY)).rejects.toMatchObject({ status: 502 });
  });
});

describe('open', () => {
  it('reads the R2 object into memory without writing a temporary file', async () => {
    stubR2(objectStore(MP4));
    const before = readdirSync(scratch);
    const file = await createVideoUploadStorage().open(KEY, 1024);
    expect(file).not.toBeNull();
    expect(readdirSync(scratch)).toEqual(before);
    expect(Buffer.from(await file!.blob.arrayBuffer()).equals(Buffer.from(MP4))).toBe(true);
    await file!.release();
  });

  it('opens a video when no temporary directory can be written', async () => {
    stubR2(objectStore(MP4));
    vi.stubEnv('TMPDIR', join(scratch, 'missing', 'tmp'));
    const file = await createVideoUploadStorage().open(KEY, 1024);
    expect(file?.blob.size).toBe(MP4.length);
  });

  it('refuses an object over the ceiling with 413', async () => {
    stubR2(objectStore(MP4));
    await expect(createVideoUploadStorage().open(KEY, MP4.length - 1)).rejects.toMatchObject({
      status: 413,
      code: 'VIDEO_UPLOAD_TOO_LARGE',
    });
  });

  it('serves a legacy object under the ceiling and refuses a larger one', async () => {
    stubLegacyObject(objectStore(MP4));
    legacyClient();
    const file = await createVideoUploadStorage().open(KEY, 1024);
    expect(file?.blob.size).toBe(MP4.length);
    await file?.release();
    await expect(createVideoUploadStorage().open(KEY, 1)).rejects.toMatchObject({ status: 413 });
  });

  it.each([
    ['announces its size', { 'content-length': '1000000' }],
    ['does not announce its size', undefined],
  ])('stops reading a large legacy object that %s', async (_label, headers) => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(100));
      },
    });
    stubLegacyObject(() => new Response(body, { status: 200, headers }));
    legacyClient();
    await expect(createVideoUploadStorage().open(KEY, 1000)).rejects.toMatchObject({ status: 413 });
    expect(pulled).toBeLessThan(20);
  });

  it('reports a 502 when the legacy download fails', async () => {
    stubLegacyObject(() => new Response('busy', { status: 503 }));
    legacyClient();
    await expect(createVideoUploadStorage().open(KEY, 1024)).rejects.toMatchObject({ status: 502 });
  });

  it('returns null when the legacy object is gone by the time it is read', async () => {
    stubLegacyObject(absent);
    legacyClient();
    await expect(createVideoUploadStorage().open(KEY, 1024)).resolves.toBeNull();
  });

  it('returns null when the object is nowhere', async () => {
    stubR2(absent);
    legacyClient({ error: NOT_FOUND });
    await expect(createVideoUploadStorage().open(KEY, 1024)).resolves.toBeNull();
  });
});

describe('remove', () => {
  it('deletes from R2 and from the legacy bucket', async () => {
    const calls = stubR2(() => new Response(null, { status: 204 }));
    const { bucket } = legacyClient();
    await expect(createVideoUploadStorage().remove([KEY])).resolves.toEqual({ error: null });
    expect(calls).toEqual([{ method: 'DELETE', url: `${BUCKET_URL}/${KEY}`, range: null }]);
    expect(bucket.remove).toHaveBeenCalledWith([KEY]);
  });

  it('reports a failure from either store without throwing', async () => {
    stubR2(() => new Response(null, { status: 500 }));
    legacyClient();
    await expect(createVideoUploadStorage().remove([KEY])).resolves.toEqual({ error: { message: 'R2 delete failed: HTTP 500' } });

    stubR2(() => new Response(null, { status: 204 }));
    legacyClient({ removeError: { message: 'busy' } });
    await expect(createVideoUploadStorage().remove([KEY])).resolves.toEqual({ error: { message: 'busy' } });
  });

  it('reports missing R2 configuration as an error result', async () => {
    vi.stubEnv('R2_ACCOUNT_ID', '');
    legacyClient();
    const result = await createVideoUploadStorage().remove([KEY]);
    expect(result.error?.message).toContain('missing R2_ACCOUNT_ID');
  });
});

describe('signVideoUploadReadUrl', () => {
  it('presigns an R2 GET when R2 holds the object', async () => {
    stubR2(objectStore(MP4));
    const url = new URL(await signVideoUploadReadUrl(KEY, 3600, legacyClient().client));
    expect(`${url.origin}${url.pathname}`).toBe(`${BUCKET_URL}/${KEY}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('3600');
  });

  it('signs the legacy object when R2 does not have it', async () => {
    stubR2(absent);
    const { client, bucket } = legacyClient();
    await expect(signVideoUploadReadUrl(KEY, 3600, client)).resolves.toBe('https://legacy.test/signed');
    expect(bucket.createSignedUrl).toHaveBeenCalledWith(KEY, 3600);
  });

  it('reuses a cached read URL for repeated requests with the same client', async () => {
    stubR2(absent);
    const { client, bucket } = legacyClient();
    await expect(signVideoUploadReadUrl(KEY, 3600, client)).resolves.toBe('https://legacy.test/signed');
    await expect(signVideoUploadReadUrl(KEY, 3600, client)).resolves.toBe('https://legacy.test/signed');
    expect(bucket.createSignedUrl).toHaveBeenCalledTimes(1);
  });
});

describe('signStoredObjectReadUrl', () => {
  it('presigns a videos object held by R2', async () => {
    stubR2(objectStore(MP4));
    const url = new URL(await signStoredObjectReadUrl('videos', KEY, 3600, legacyClient().client));
    expect(`${url.origin}${url.pathname}`).toBe(`${BUCKET_URL}/${KEY}`);
  });

  it('presigns an uploads object under its uploads-prefixed key', async () => {
    stubR2(objectStore(MP4));
    const path = 'scheduled-media/user-1/img.jpg';
    const url = new URL(await signStoredObjectReadUrl('uploads', path, 3600, legacyClient().client));
    expect(`${url.origin}${url.pathname}`).toBe(`${BUCKET_URL}/uploads/${path}`);
  });

  it('signs the legacy uploads object when R2 does not have it', async () => {
    stubR2(absent);
    const { client, bucket } = legacyClient();
    const path = 'scheduled-media/user-1/img.jpg';
    await expect(signStoredObjectReadUrl('uploads', path, 3600, client)).resolves.toBe('https://legacy.test/signed');
    expect(bucket.createSignedUrl).toHaveBeenCalledWith(path, 3600);
  });
});

describe('readToMediaFile', () => {
  it('stops reading at the ceiling', async () => {
    await expect(readToMediaFile(new Response(MP4).body!, 1)).rejects.toThrow('media is larger than 1 bytes');
  });

  it('keeps every chunk in order', async () => {
    const parts = [Uint8Array.from([1, 2]), Uint8Array.from([3]), Uint8Array.from([4, 5, 6])];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const part of parts) controller.enqueue(part);
        controller.close();
      },
    });
    const file = await readToMediaFile(body, 6);
    expect([...new Uint8Array(await file.blob.arrayBuffer())]).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
