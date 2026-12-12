import { afterEach, describe, expect, it, vi } from 'vitest';

import { PersonaPhotoUploadError, withUploadedPhoto } from '@/lib/persona-photo-client';

const UPLOAD_ID = '22222222-2222-4222-8222-222222222222';

type Call = { url: string; method: string; contentType: string | null; body: unknown };

function stubFetch(answers: Array<() => Response>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    calls.push({ url, method: init.method ?? 'GET', contentType: headers.get('content-type'), body: init.body });
    const next = answers.shift();
    if (next === undefined) throw new Error('unexpected fetch');
    return next();
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function form(photo?: File): FormData {
  const data = new FormData();
  data.append('name', 'Ana');
  if (photo !== undefined) data.append('photo', photo);
  return data;
}

describe('withUploadedPhoto', () => {
  it('leaves a form without a photo as it is', async () => {
    const calls = stubFetch([]);
    const data = form();
    expect(await withUploadedPhoto(data)).toBe(data);
    expect(calls).toEqual([]);
  });

  it('mints a link, puts the photo, completes it and sends its upload id instead of the file', async () => {
    const photo = new File([new Uint8Array([1, 2, 3])], 'me.png', { type: 'image/png' });
    const calls = stubFetch([
      () => Response.json({ success: true, uploadId: UPLOAD_ID, signedUrl: 'https://r2.test/k?X-Amz-Signature=s' }),
      () => new Response(null, { status: 200 }),
      () => Response.json({ success: true }),
    ]);
    const sent = await withUploadedPhoto(form(photo));
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ['POST', '/api/persona/photo-upload-url'],
      ['PUT', 'https://r2.test/k?X-Amz-Signature=s'],
      ['POST', `/api/videos/uploads/${UPLOAD_ID}/complete`],
    ]);
    expect(JSON.parse(String(calls[0]?.body))).toEqual({ contentType: 'image/png', sizeBytes: 3 });
    expect(calls[1]?.contentType).toBe('image/png');
    expect(sent.get('photo')).toBeNull();
    expect(sent.get('photoUploadId')).toBe(UPLOAD_ID);
    expect(sent.get('name')).toBe('Ana');
  });

  it('reports the server error when the photo is refused', async () => {
    const photo = new File([new Uint8Array([1])], 'me.gif', { type: 'image/gif' });
    stubFetch([() => Response.json({ success: false, error: 'Use JPEG, PNG or WebP.' }, { status: 400 })]);
    await expect(withUploadedPhoto(form(photo))).rejects.toEqual(new PersonaPhotoUploadError('Use JPEG, PNG or WebP.'));
  });

  it('fails when the storage refuses the bytes', async () => {
    const photo = new File([new Uint8Array([1])], 'me.png', { type: 'image/png' });
    stubFetch([
      () => Response.json({ success: true, uploadId: UPLOAD_ID, signedUrl: 'https://r2.test/k' }),
      () => new Response(null, { status: 403 }),
    ]);
    await expect(withUploadedPhoto(form(photo))).rejects.toBeInstanceOf(PersonaPhotoUploadError);
  });
});
