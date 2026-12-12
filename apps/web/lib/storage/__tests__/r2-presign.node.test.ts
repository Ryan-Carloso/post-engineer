import { AwsClient } from 'aws4fetch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { presignR2Put } from '@/lib/storage/r2-objects';

const BUCKET = 'https://acct123.r2.cloudflarestorage.com/videos';
const KEY = 'user-1/persona-photos/abc.png';

type Attempt = { method: string; url: string; contentType: string | null; at: Date };

function amzDate(value: string): Date {
  const iso = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}T${value.slice(9, 11)}:${value.slice(11, 13)}:${value.slice(13, 15)}Z`;
  return new Date(iso);
}

async function r2Accepts(signedUrl: string, attempt: Attempt): Promise<boolean> {
  const presented = new URL(signedUrl);
  const requested = new URL(attempt.url);
  const signature = presented.searchParams.get('X-Amz-Signature');
  const datetime = presented.searchParams.get('X-Amz-Date');
  const expires = Number(presented.searchParams.get('X-Amz-Expires'));
  if (signature === null || datetime === null || !Number.isFinite(expires)) return false;
  if (attempt.at.getTime() > amzDate(datetime).getTime() + expires * 1000) return false;
  const client = new AwsClient({ accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'secret-example', service: 's3', region: 'auto' });
  const headers: Record<string, string> = {};
  if (attempt.contentType !== null) headers['Content-Type'] = attempt.contentType;
  const resigned = await client.sign(`${requested.origin}${requested.pathname}?X-Amz-Expires=${expires}`, {
    method: attempt.method,
    headers,
    aws: { signQuery: true, allHeaders: true, datetime },
  });
  return new URL(resigned.url).searchParams.get('X-Amz-Signature') === signature;
}

beforeEach(() => {
  vi.stubEnv('R2_ACCOUNT_ID', 'acct123');
  vi.stubEnv('R2_ACCESS_KEY_ID', 'AKIDEXAMPLE');
  vi.stubEnv('R2_SECRET_ACCESS_KEY', 'secret-example');
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-11T10:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('presignR2Put', () => {
  it('signs one PUT for the server-chosen key with the content type signed in', async () => {
    const url = new URL(await presignR2Put(KEY, 'image/png', 300));
    expect(`${url.origin}${url.pathname}`).toBe(`${BUCKET}/${KEY}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host');
  });

  it('works only as a PUT of its own key with its own content type', async () => {
    const signed = await presignR2Put(KEY, 'image/png', 300);
    const at = new Date('2026-12-11T10:01:00.000Z');
    const put = (url: string, contentType: string | null, method = 'PUT') => r2Accepts(signed, { method, url, contentType, at });
    expect(await put(`${BUCKET}/${KEY}`, 'image/png')).toBe(true);
    expect(await put(`${BUCKET}/user-2/persona-photos/abc.png`, 'image/png')).toBe(false);
    expect(await put(`${BUCKET}/${KEY}`, 'image/gif')).toBe(false);
    expect(await put(`${BUCKET}/${KEY}`, null, 'GET')).toBe(false);
    expect(await put(`${BUCKET}/${KEY}`, null, 'DELETE')).toBe(false);
    expect(await put(`${BUCKET}/`, null, 'GET')).toBe(false);
  });

  it('stops working once it expires', async () => {
    const signed = await presignR2Put(KEY, 'image/png', 1);
    const request = (at: Date) => r2Accepts(signed, { method: 'PUT', url: `${BUCKET}/${KEY}`, contentType: 'image/png', at });
    expect(await request(new Date('2026-12-11T10:00:01.000Z'))).toBe(true);
    expect(await request(new Date('2026-12-11T10:00:02.000Z'))).toBe(false);
  });

  it('gives an anonymous request nothing to present', async () => {
    expect(await r2Accepts(`${BUCKET}/${KEY}`, { method: 'GET', url: `${BUCKET}/${KEY}`, contentType: null, at: new Date() })).toBe(false);
  });
});
