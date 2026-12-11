import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { TimeoutError } from '@/lib/errors';
import { supabaseTimeoutFetch } from '../timeout-fetch';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

function elapsedOf(promise: Promise<Response>): () => number {
  const startedAt = Date.now();
  let elapsed = Number.POSITIVE_INFINITY;
  promise.catch(() => { elapsed = Date.now() - startedAt; });
  return () => elapsed;
}

describe('supabaseTimeoutFetch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockFetch.mockReset();
    mockFetch.mockReturnValue(new Promise<Response>(() => {}));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('bounds a hung PostgREST call at 15s instead of leaving the request open', async () => {
    const promise = supabaseTimeoutFetch('https://project.supabase.co/rest/v1/scheduled_posts', {
      method: 'POST',
      body: '{}',
    });
    const assertion = expect(promise).rejects.toBeInstanceOf(TimeoutError);

    await vi.advanceTimersByTimeAsync(15_000);
    await assertion;

    const signal = mockFetch.mock.calls[0][1].signal as AbortSignal;
    expect(signal.aborted).toBe(true);
  });

  it('lets a storage upload outlive the 120s transfer budget, matching the YouTube upload window', async () => {
    const upload = supabaseTimeoutFetch('https://project.supabase.co/storage/v1/object/publish/clip.mp4', {
      method: 'POST',
    });
    const elapsed = elapsedOf(upload);
    const rejection = expect(upload).rejects.toBeInstanceOf(TimeoutError);

    await vi.advanceTimersByTimeAsync(599_000);
    expect(elapsed()).toBe(Number.POSITIVE_INFINITY);

    await vi.advanceTimersByTimeAsync(1_000);
    await rejection;
    expect(elapsed()).toBe(600_000);
  });

  it('keeps storage downloads on the 120s transfer budget', async () => {
    const download = supabaseTimeoutFetch('https://project.supabase.co/storage/v1/object/publish/clip.mp4', {
      method: 'GET',
    });
    const elapsed = elapsedOf(download);
    const rejection = expect(download).rejects.toBeInstanceOf(TimeoutError);

    await vi.advanceTimersByTimeAsync(119_000);
    expect(elapsed()).toBe(Number.POSITIVE_INFINITY);

    await vi.advanceTimersByTimeAsync(1_000);
    await rejection;
    expect(elapsed()).toBe(120_000);
  });

  it('keeps storage metadata calls on the 15s request budget instead of an upload budget', async () => {
    const list = supabaseTimeoutFetch('https://project.supabase.co/storage/v1/object/list/publish', {
      method: 'POST',
      body: JSON.stringify({ prefix: '' }),
    });
    const elapsed = elapsedOf(list);
    const rejection = expect(list).rejects.toBeInstanceOf(TimeoutError);

    await vi.advanceTimersByTimeAsync(15_000);
    await rejection;
    expect(elapsed()).toBe(15_000);
  });

  it('treats a signed upload PUT as an upload, not as metadata', async () => {
    const put = supabaseTimeoutFetch('https://project.supabase.co/storage/v1/object/upload/sign/videos/clip.mp4?token=abc', {
      method: 'PUT',
    });
    const elapsed = elapsedOf(put);
    const rejection = expect(put).rejects.toBeInstanceOf(TimeoutError);

    await vi.advanceTimersByTimeAsync(599_000);
    expect(elapsed()).toBe(Number.POSITIVE_INFINITY);

    await vi.advanceTimersByTimeAsync(1_000);
    await rejection;
    expect(elapsed()).toBe(600_000);
  });

  it('treats a signed download GET as a transfer, not as metadata', async () => {
    const download = supabaseTimeoutFetch('https://project.supabase.co/storage/v1/object/sign/videos/clip.mp4?token=abc', {
      method: 'GET',
    });
    const elapsed = elapsedOf(download);
    const rejection = expect(download).rejects.toBeInstanceOf(TimeoutError);

    await vi.advanceTimersByTimeAsync(119_000);
    expect(elapsed()).toBe(Number.POSITIVE_INFINITY);

    await vi.advanceTimersByTimeAsync(1_000);
    await rejection;
    expect(elapsed()).toBe(120_000);
  });

  it('passes through a response that arrives before the deadline', async () => {
    mockFetch.mockResolvedValue(new Response('[]', { status: 200 }));

    const response = await supabaseTimeoutFetch('https://project.supabase.co/rest/v1/social_accounts');

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('[]');
  });
});
