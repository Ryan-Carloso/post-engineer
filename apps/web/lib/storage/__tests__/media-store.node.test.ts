import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: vi.fn() }));
vi.mock('@/lib/storage/r2-objects', async () => (await import('@/test/r2-objects-mock')).r2ObjectsMock());

import type { SupabaseClient } from '@supabase/supabase-js';
import { mediaKey, putMedia, readMedia, removeMedia, signMediaReadUrl } from '@/lib/storage/media-store';
import { deleteR2Object, getR2Object, headR2Object, putR2Object } from '@/lib/storage/r2-objects';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

function legacy(options: { download?: Blob; downloadError?: { message: string; status?: number }; signed?: string | null; removeError?: { message: string } } = {}) {
  const bucket = {
    download: vi.fn(async () =>
      options.download === undefined
        ? { data: null, error: options.downloadError ?? { message: 'Object not found' } }
        : { data: options.download, error: null },
    ),
    createSignedUrl: vi.fn(async () =>
      options.signed === null ? { data: null, error: { message: 'gone' } } : { data: { signedUrl: options.signed ?? 'https://legacy.test/signed' }, error: null },
    ),
    remove: vi.fn(async () => ({ error: options.removeError ?? null })),
  };
  const from = vi.fn(() => bucket);
  const client = { storage: { from } } as unknown as SupabaseClient;
  vi.mocked(createSupabaseServiceClient).mockReturnValue(client as never);
  return { client, bucket, from };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('R2_ACCOUNT_ID', 'acct123');
  vi.stubEnv('R2_ACCESS_KEY_ID', 'AKIDEXAMPLE');
  vi.stubEnv('R2_SECRET_ACCESS_KEY', 'secret-example');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('mediaKey', () => {
  it('keeps each area under its own prefix', () => {
    expect(mediaKey('personas', 'u/p/photo.png')).toBe('personas/u/p/photo.png');
    expect(mediaKey('uploads', 'scheduled-media/u/a.jpg')).toBe('uploads/scheduled-media/u/a.jpg');
  });

  it.each(['', '/abs', 'a/../b', 'a//b', './a'])('refuses the path %j', (path) => {
    expect(() => mediaKey('personas', path)).toThrow('Invalid personas media path');
  });
});

describe('putMedia', () => {
  it('writes the object under the prefixed key with its content type', async () => {
    await putMedia('personas', 'u/p/photo.png', new Uint8Array([1, 2]), 'image/png');
    expect(putR2Object).toHaveBeenCalledWith('personas/u/p/photo.png', new Uint8Array([1, 2]), 'image/png');
  });
});

describe('readMedia', () => {
  it('reads from R2 first', async () => {
    vi.mocked(getR2Object).mockResolvedValueOnce(new Response(new Uint8Array([7, 8])));
    await expect(readMedia('uploads', 'scheduled-media/u/a.jpg')).resolves.toEqual(new Uint8Array([7, 8]));
    expect(createSupabaseServiceClient).not.toHaveBeenCalled();
  });

  it('falls back to the legacy bucket, and returns null when neither has it', async () => {
    const held = legacy({ download: new Blob([new Uint8Array([9])]) });
    await expect(readMedia('uploads', 'x/a.jpg', held.client)).resolves.toEqual(new Uint8Array([9]));
    expect(held.from).toHaveBeenCalledWith('uploads');
    await expect(readMedia('uploads', 'x/a.jpg', legacy().client)).resolves.toBeNull();
  });

  it('throws on any other legacy failure so the caller can retry', async () => {
    const down = legacy({ downloadError: { message: 'pool exhausted', status: 503 } });
    await expect(readMedia('uploads', 'x/a.jpg', down.client)).rejects.toThrow('legacy storage download failed: pool exhausted');
  });

  it('keeps the legacy storage error as the cause', async () => {
    const downloadError = { message: 'pool exhausted', status: 503 };
    const thrown = await readMedia('uploads', 'x/a.jpg', legacy({ downloadError }).client).catch((error: unknown) => error);
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as { cause?: unknown }).cause).toEqual(downloadError);
  });
});

describe('removeMedia', () => {
  it('deletes from R2 and from the legacy bucket', async () => {
    const { client, bucket } = legacy();
    await expect(removeMedia('personas', ['u/p/a.png', 'u/p/b.png'], client)).resolves.toEqual({ error: null });
    expect(deleteR2Object).toHaveBeenCalledWith('personas/u/p/a.png');
    expect(deleteR2Object).toHaveBeenCalledWith('personas/u/p/b.png');
    expect(bucket.remove).toHaveBeenCalledWith(['u/p/a.png', 'u/p/b.png']);
  });

  it('reports a failure from R2 or from the legacy bucket without throwing', async () => {
    vi.mocked(deleteR2Object).mockRejectedValueOnce(new Error('R2 delete failed: HTTP 500'));
    await expect(removeMedia('personas', ['a/b.png'], legacy().client)).resolves.toEqual({ error: { message: 'R2 delete failed: HTTP 500' } });
    await expect(removeMedia('personas', ['a/b.png'], legacy({ removeError: { message: 'busy' } }).client)).resolves.toEqual({
      error: { message: 'legacy bucket: busy' },
    });
  });

  it('still deletes from the legacy bucket when an R2 delete fails, and joins both errors', async () => {
    vi.mocked(deleteR2Object).mockRejectedValueOnce(new Error('R2 delete failed: HTTP 500'));
    const { client, bucket } = legacy({ removeError: { message: 'busy' } });
    await expect(removeMedia('personas', ['a/b.png', 'a/c.png'], client)).resolves.toEqual({
      error: { message: 'R2 delete failed: HTTP 500; legacy bucket: busy' },
    });
    expect(deleteR2Object).toHaveBeenCalledWith('personas/a/c.png');
    expect(bucket.remove).toHaveBeenCalledWith(['a/b.png', 'a/c.png']);
  });

  it('reports a legacy delete that throws', async () => {
    const { client, bucket } = legacy();
    bucket.remove.mockRejectedValueOnce(new Error('socket hang up'));
    await expect(removeMedia('uploads', ['a/b.jpg'], client)).resolves.toEqual({ error: { message: 'legacy bucket: socket hang up' } });
    expect(deleteR2Object).toHaveBeenCalledWith('uploads/a/b.jpg');
  });

  it('uses the service client when none is given', async () => {
    const { bucket } = legacy();
    await removeMedia('uploads', ['a/b.jpg']);
    expect(bucket.remove).toHaveBeenCalledWith(['a/b.jpg']);
  });
});

describe('signMediaReadUrl', () => {
  it('presigns an R2 GET for an object R2 holds', async () => {
    vi.mocked(headR2Object).mockResolvedValueOnce({ sizeBytes: 3 });
    const url = new URL(await signMediaReadUrl('personas', 'u/p/photo.png', 3600, legacy().client));
    expect(url.pathname).toBe('/videos/personas/u/p/photo.png');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('3600');
  });

  it('keeps one R2 URL for a whole window, whichever process signs it, then moves on', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(headR2Object).mockResolvedValue({ sizeBytes: 3 });
      const windowSeconds = 30 * 60;
      const ttlSeconds = 90 * 60;
      const windowStart = Math.floor(Date.now() / (windowSeconds * 1000)) * windowSeconds * 1000;
      const signAt = async (offsetSeconds: number, client = legacy().client): Promise<string> => {
        vi.setSystemTime(windowStart + offsetSeconds * 1000);
        return signMediaReadUrl('personas', 'u/p/photo.png', ttlSeconds, client, { stableForSeconds: windowSeconds });
      };
      const first = await signAt(1);
      await expect(signAt(900)).resolves.toBe(first);
      await expect(signAt(windowSeconds - 1)).resolves.toBe(first);
      const next = await signAt(windowSeconds);
      expect(next).not.toBe(first);
      expect(new URL(first).searchParams.get('X-Amz-Expires')).toBe(String(ttlSeconds));
      const cached = legacy().client;
      await expect(signAt(windowSeconds - 1, cached)).resolves.toBe(first);
      await expect(signAt(windowSeconds, cached)).resolves.toBe(next);
    } finally {
      vi.useRealTimers();
      vi.mocked(headR2Object).mockReset();
    }
  });

  it('signs the legacy object when R2 does not have it, and throws when that fails', async () => {
    const held = legacy({ signed: 'https://legacy.test/photo' });
    await expect(signMediaReadUrl('personas', 'u/p/photo.png', 60, held.client)).resolves.toBe('https://legacy.test/photo');
    expect(held.bucket.createSignedUrl).toHaveBeenCalledWith('u/p/photo.png', 60);
    await expect(signMediaReadUrl('personas', 'u/p/photo.png', 60, legacy({ signed: null }).client)).rejects.toThrow('gone');
    await expect(signMediaReadUrl('personas', 'u/p/photo.png', 60, legacy({ signed: '' }).client)).rejects.toThrow('no url');
  });

  it('does not cache a failed signing attempt', async () => {
    const held = legacy({ signed: null });
    const path = 'scheduled-media/u/retry.jpg';
    await expect(signMediaReadUrl('uploads', path, 3600, held.client)).rejects.toThrow('gone');
    held.bucket.createSignedUrl.mockResolvedValueOnce({
      data: { signedUrl: 'https://legacy.test/retry' },
      error: null,
    });
    await expect(signMediaReadUrl('uploads', path, 3600, held.client)).resolves.toBe('https://legacy.test/retry');
    expect(held.bucket.createSignedUrl).toHaveBeenCalledTimes(2);
  });

  it('shares one cache entry between the implicit floor and its explicit value', async () => {
    const held = legacy({ signed: 'https://legacy.test/shared' });
    const path = 'scheduled-media/u/shared.jpg';
    await expect(signMediaReadUrl('uploads', path, 3600, held.client)).resolves.toBe('https://legacy.test/shared');
    await expect(signMediaReadUrl('uploads', path, 3600, held.client, { minRemainingMs: 3_300_000 })).resolves.toBe('https://legacy.test/shared');
    expect(held.bucket.createSignedUrl).toHaveBeenCalledTimes(1);
  });

  it('reuses a signed URL for the same client and path until near expiry', async () => {
    vi.useFakeTimers();
    try {
      const held = legacy({ signed: 'https://legacy.test/cached-photo' });
      const path = 'scheduled-media/u/cached.jpg';
      await expect(signMediaReadUrl('uploads', path, 3600, held.client)).resolves.toBe('https://legacy.test/cached-photo');
      await expect(signMediaReadUrl('uploads', path, 3600, held.client)).resolves.toBe('https://legacy.test/cached-photo');
      expect(held.bucket.createSignedUrl).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(55 * 60_000 + 1);
      held.bucket.createSignedUrl.mockResolvedValueOnce({
        data: { signedUrl: 'https://legacy.test/cached-photo-2' },
        error: null,
      });
      await expect(signMediaReadUrl('uploads', path, 3600, held.client)).resolves.toBe('https://legacy.test/cached-photo-2');
      expect(held.bucket.createSignedUrl).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
