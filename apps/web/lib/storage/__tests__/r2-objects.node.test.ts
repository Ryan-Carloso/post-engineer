import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { putR2Object } from '@/lib/storage/r2-objects';

beforeEach(() => {
  vi.stubEnv('R2_ACCOUNT_ID', 'acct123');
  vi.stubEnv('R2_ACCESS_KEY_ID', 'AKIDEXAMPLE');
  vi.stubEnv('R2_SECRET_ACCESS_KEY', 'secret-example');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('putR2Object', () => {
  it('sends a signed PUT with the body, its length and its content type', async () => {
    const seen: Array<{ method: string; url: string; type: string | null; length: string | null; body: number[] }> = [];
    vi.stubGlobal('fetch', async (request: Request) => {
      seen.push({
        method: request.method,
        url: request.url,
        type: request.headers.get('content-type'),
        length: request.headers.get('content-length'),
        body: [...new Uint8Array(await request.arrayBuffer())],
      });
      return new Response(null, { status: 200 });
    });
    await putR2Object('personas/u/p/photo.png', new Uint8Array([1, 2, 3]), 'image/png');
    expect(seen).toEqual([
      {
        method: 'PUT',
        url: 'https://acct123.r2.cloudflarestorage.com/videos/personas/u/p/photo.png',
        type: 'image/png',
        length: '3',
        body: [1, 2, 3],
      },
    ]);
  });

  it('throws on a refusal and names the status without the key', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 403 }));
    await expect(putR2Object('k', new Uint8Array([1]), 'image/png')).rejects.toThrow('R2 upload failed: HTTP 403');
  });

  it('throws R2NotConfiguredError before any request without credentials', async () => {
    vi.stubEnv('R2_ACCOUNT_ID', '');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    await expect(putR2Object('k', new Uint8Array([1]), 'image/png')).rejects.toThrow('R2 storage is not configured');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
