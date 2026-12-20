import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PostEngineerClient } from '../client.js';
import { appendPersonaAvatar } from '../persona-avatar.js';
import { ImageTooLargeError } from '../errors.js';
import { MAX_PERSONA_PHOTO_BYTES } from '../limits.js';
import { CreatePersonaSchema, UpdatePersonaSchema } from '../tools.js';

const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;

function okFetch(body: unknown = { success: true }): FetchMock {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify(body), { status: 200 }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const UPLOAD_ID = '22222222-2222-4222-8222-222222222222';

function signedUploadFetch(): FetchMock {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url.endsWith('/api/persona/photo-upload-url')) {
      return Response.json({ success: true, uploadId: UPLOAD_ID, signedUrl: 'https://r2.test/k?X-Amz-Signature=s', expiresAt: '2026-12-11T10:05:00.000Z', maxBytes: MAX_PERSONA_PHOTO_BYTES });
    }
    if (url.startsWith('https://r2.test/')) return new Response(null, { status: 200 });
    if (url.includes('/complete')) {
      return Response.json({ success: true, uploadId: UPLOAD_ID, status: 'ready', sizeBytes: JPEG_BYTES.length, contentType: 'image/jpeg' });
    }
    return Response.json({ success: true });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function sentForm(fetchMock: FetchMock, index = 0): FormData {
  const init: unknown = fetchMock.mock.calls[index]?.[1];
  if (typeof init !== 'object' || init === null || !('body' in init) || !(init.body instanceof FormData)) {
    throw new Error('expected a multipart request');
  }
  return init.body;
}

describe('persona avatar from a local file (avatarPath)', () => {
  let dir: string;
  let photoPath: string;
  let client: PostEngineerClient;

  beforeEach(async () => {
    vi.restoreAllMocks();
    dir = mkdtempSync(join(tmpdir(), 'pe-mcp-avatar-'));
    photoPath = join(dir, 'beige-sweater.jpg');
    await writeFile(photoPath, JPEG_BYTES);
    client = new PostEngineerClient({ apiKey: 'test-token-123' });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    rmSync(dir, { recursive: true, force: true });
  });

  it('updatePersona sends avatarPath by signed upload and passes only its upload id', async () => {
    const fetchMock = signedUploadFetch();
    await client.updatePersona({ personaId: 'p-1', avatarPath: photoPath });

    const calls = fetchMock.mock.calls.map(([url, init]) => [init?.method, String(url).replace(client.baseUrl, '')]);
    expect(calls).toEqual([
      ['POST', '/api/persona/photo-upload-url'],
      ['PUT', 'https://r2.test/k?X-Amz-Signature=s'],
      ['POST', `/api/videos/uploads/${UPLOAD_ID}/complete`],
      ['PATCH', '/api/persona?personaId=p-1'],
    ]);
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ contentType: 'image/jpeg', sizeBytes: JPEG_BYTES.length });
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get('content-type')).toBe('image/jpeg');
    const form = sentForm(fetchMock, 3);
    expect(form.get('photoUploadId')).toBe(UPLOAD_ID);
    expect(form.has('photo')).toBe(false);
    expect(form.has('avatarUrl')).toBe(false);
  });

  it('stops before the persona request when storage refuses the photo', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) =>
      String(input).startsWith('https://r2.test/')
        ? new Response(null, { status: 403 })
        : Response.json({ success: true, uploadId: UPLOAD_ID, signedUrl: 'https://r2.test/k?X-Amz-Signature=s', expiresAt: '2026-12-11T10:05:00.000Z', maxBytes: 1 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const failure = client.updatePersona({ personaId: 'p-1', avatarPath: photoPath });
    await expect(failure).rejects.toThrow('Failed to upload the file to storage: HTTP 403.');
    await expect(failure).rejects.not.toThrow('X-Amz-Signature');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('updatePersona sends no face field when neither source is given', async () => {
    const fetchMock = okFetch();
    await client.updatePersona({ personaId: 'p-1', name: 'Renamed' });

    const form = sentForm(fetchMock);
    expect(form.has('photo')).toBe(false);
    expect(form.has('avatarUrl')).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('createPersona rejects an avatarPath that is not a regular file before any fetch', async () => {
    const fetchMock = okFetch();
    const zero = join(dir, 'zero.jpg');
    symlinkSync('/dev/zero', zero);
    await expect(
      client.createPersona({ accounts: { youtube: ['acct-1'] }, name: 'Ryan', isRealPerson: false, avatarPath: zero }),
    ).rejects.toThrow(`Image "${zero}" is not a regular file.`);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('appendPersonaAvatar rejects a photo over the size limit and an empty photo', async () => {
    const large = join(dir, 'large.jpg');
    await writeFile(large, Buffer.alloc(MAX_PERSONA_PHOTO_BYTES + 1, 0xff));
    await expect(appendPersonaAvatar(client, new FormData(), { avatarPath: large })).rejects.toBeInstanceOf(ImageTooLargeError);
    const empty = join(dir, 'empty.jpg');
    await writeFile(empty, Buffer.alloc(0));
    await expect(appendPersonaAvatar(client, new FormData(), { avatarPath: empty })).rejects.toThrow(`Image "${empty}" is empty.`);
  });

  it('appendPersonaAvatar leaves the form untouched without an avatarPath', async () => {
    const form = new FormData();
    await appendPersonaAvatar(client, form, { avatarPath: null });
    await appendPersonaAvatar(client, form, {});
    expect([...form.keys()]).toEqual([]);
  });
});

describe('persona avatar schema', () => {
  const base = { name: 'Ryan', isRealPerson: false, accounts: { youtube: ['acct-1'] } };

  it('create accepts avatarPath alone', () => {
    expect(CreatePersonaSchema.safeParse({ ...base, avatarPath: '/tmp/face.jpg' }).success).toBe(true);
  });

  it('create accepts a persona with no photo: the photo is optional', () => {
    expect(CreatePersonaSchema.safeParse(base).success).toBe(true);
  });

  it('create drops a remote avatarUrl instead of forwarding it', () => {
    const parsed = CreatePersonaSchema.safeParse({ ...base, avatarUrl: 'https://example.com/face.png' });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect('avatarUrl' in parsed.data).toBe(false);
  });

  it('update accepts no photo and an avatarPath', () => {
    expect(UpdatePersonaSchema.safeParse({ personaId: 'p-1' }).success).toBe(true);
    expect(UpdatePersonaSchema.safeParse({ personaId: 'p-1', avatarPath: '/tmp/face.jpg' }).success).toBe(true);
  });
});
