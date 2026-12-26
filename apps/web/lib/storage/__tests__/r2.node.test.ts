import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { R2NotConfiguredError, R2_MEDIA_BUCKET, presignR2Get, r2Config, r2ObjectUrl } from '@/lib/storage/r2';

beforeEach(() => {
  vi.stubEnv('R2_ENDPOINT', '');
  vi.stubEnv('R2_ACCOUNT_ID', 'acct123');
  vi.stubEnv('R2_ACCESS_KEY_ID', 'AKIDEXAMPLE');
  vi.stubEnv('R2_SECRET_ACCESS_KEY', 'secret-example');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('r2Config', () => {
  it('targets the shared media bucket of the account', () => {
    expect(R2_MEDIA_BUCKET).toBe('videos');
    expect(r2Config().bucketUrl).toBe('https://acct123.r2.cloudflarestorage.com/videos');
    expect(r2Config('other').bucketUrl).toBe('https://acct123.r2.cloudflarestorage.com/other');
  });

  it('uses a custom endpoint without requiring the account id', () => {
    vi.stubEnv('R2_ENDPOINT', 'http://127.0.0.1:9000/');
    vi.stubEnv('R2_ACCOUNT_ID', '');
    expect(r2Config().bucketUrl).toBe('http://127.0.0.1:9000/videos');
    expect(r2Config('other').bucketUrl).toBe('http://127.0.0.1:9000/other');
  });

  it('still requires the access keys when a custom endpoint is set', () => {
    vi.stubEnv('R2_ENDPOINT', 'http://127.0.0.1:9000');
    vi.stubEnv('R2_ACCOUNT_ID', '');
    vi.stubEnv('R2_SECRET_ACCESS_KEY', '');
    expect(() => r2Config()).toThrow('R2 storage is not configured; missing R2_SECRET_ACCESS_KEY');
    expect(() => r2Config()).not.toThrow('R2_ACCOUNT_ID');
  });

  it('names every missing variable', () => {
    vi.stubEnv('R2_ACCOUNT_ID', '  ');
    vi.stubEnv('R2_SECRET_ACCESS_KEY', '');
    expect(() => r2Config()).toThrow(R2NotConfiguredError);
    expect(() => r2Config()).toThrow('R2 storage is not configured; missing R2_ACCOUNT_ID, R2_SECRET_ACCESS_KEY');
  });
});

describe('r2ObjectUrl', () => {
  it('encodes each path segment and keeps the slashes', () => {
    expect(r2ObjectUrl('https://x.test/videos', 'user 1/direct-uploads/a+b.mp4')).toBe(
      'https://x.test/videos/user%201/direct-uploads/a%2Bb.mp4',
    );
  });
});

describe('presignR2Get', () => {
  it('signs a GET URL that expires after the requested time and leaks no secret', async () => {
    const url = new URL(await presignR2Get('user-1/direct-uploads/a.mp4', 900));
    expect(url.pathname).toBe('/videos/user-1/direct-uploads/a.mp4');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(url.searchParams.get('X-Amz-Credential')).toContain('AKIDEXAMPLE');
    expect(url.toString()).not.toContain('secret-example');
  });

  it('signs as of a given time, so the same time gives the same URL', async () => {
    const signedAt = new Date('2026-12-11T12:00:00.000Z');
    const url = await presignR2Get('personas/u/p/photo.png', 900, signedAt);
    expect(new URL(url).searchParams.get('X-Amz-Date')).toBe('20261211T120000Z');
    await expect(presignR2Get('personas/u/p/photo.png', 900, signedAt)).resolves.toBe(url);
  });

  it('throws R2NotConfiguredError without credentials', async () => {
    vi.stubEnv('R2_ACCESS_KEY_ID', '');
    await expect(presignR2Get('k', 900)).rejects.toBeInstanceOf(R2NotConfiguredError);
  });
});
