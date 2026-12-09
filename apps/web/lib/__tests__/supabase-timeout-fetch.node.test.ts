import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { TimeoutError } from '../errors';
import { supabaseTimeoutFetch } from '../supabase/timeout-fetch';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

describe('supabaseTimeoutFetch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('bounds a hung PostgREST call at 15s instead of leaving the request open', async () => {
    mockFetch.mockReturnValue(new Promise<Response>(() => {}));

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

  it('gives storage object transfers a longer budget than REST calls', async () => {
    mockFetch.mockReturnValue(new Promise<Response>(() => {}));

    const upload = supabaseTimeoutFetch('https://project.supabase.co/storage/v1/object/publish/clip.mp4', {
      method: 'POST',
    });
    let settledAt = Number.POSITIVE_INFINITY;
    const rejection = expect(upload).rejects.toBeInstanceOf(TimeoutError);
    upload.catch(() => { settledAt = Date.now(); });

    await vi.advanceTimersByTimeAsync(119_000);
    expect(settledAt).toBe(Number.POSITIVE_INFINITY);

    await vi.advanceTimersByTimeAsync(1_000);
    await rejection;
    expect(settledAt).toBeGreaterThan(15_000);
  });

  it('passes through a response that arrives before the deadline', async () => {
    const response = new Response('[]', { status: 200 });
    mockFetch.mockResolvedValue(response);

    await expect(supabaseTimeoutFetch('https://project.supabase.co/rest/v1/social_accounts')).resolves.toBe(response);
  });
});
