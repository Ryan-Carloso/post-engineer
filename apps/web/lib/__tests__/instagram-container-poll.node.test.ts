import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockPost = vi.fn();
const mockGet = vi.fn();

vi.mock('axios', () => ({
  default: {
    post: (...args: unknown[]) => mockPost(...args),
    get: (...args: unknown[]) => mockGet(...args),
    isAxiosError: vi.fn((err: unknown) => {
      return err && typeof err === 'object' && 'isAxiosError' in err;
    }),
  },
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    generateLogId: () => 'log-1',
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    logUploadProgress: vi.fn(),
  },
}));

import { InstagramService } from '@/lib/instagram';
import { InstagramApiError } from '@/lib/errors';

describe('InstagramService container poll budget', () => {
  const envBackup = { ...process.env };
  const DEADLINE_MS = 120_000;

  beforeEach(() => {
    vi.useFakeTimers();
    process.env.INSTAGRAM_CLIENT_ID = 'test-id';
    process.env.INSTAGRAM_CLIENT_SECRET = 'test-secret';
    process.env.INSTAGRAM_REDIRECT_URI = 'https://test.com/callback';
    mockPost.mockReset();
    mockGet.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    process.env = { ...envBackup };
  });

  it('stops polling at the wall-clock deadline instead of spending every attempt', async () => {
    mockPost.mockResolvedValue({ data: { id: 'stuck-container' } });
    mockGet.mockImplementation((_url: string, options: { timeout: number }) =>
      new Promise((resolve) => {
        setTimeout(() => resolve({ data: { status_code: 'IN_PROGRESS' } }), options.timeout);
      }),
    );

    const startedAt = Date.now();
    let settledAt = Number.POSITIVE_INFINITY;
    const service = new InstagramService();
    const result = service
      .publishMedia('user', 'tok', 'cap', 'https://example.com/vid.mp4', true)
      .catch((caught: unknown) => {
        settledAt = Date.now();
        return caught;
      });

    await vi.advanceTimersByTimeAsync(DEADLINE_MS + 60_000);
    const error = await result;

    expect(error).toBeInstanceOf(InstagramApiError);
    expect((error as InstagramApiError).message).toContain('Timed out waiting for media processing');
    expect(settledAt - startedAt).toBeLessThanOrEqual(DEADLINE_MS + 1_000);
    expect(mockGet.mock.calls.length).toBeLessThan(30);
    const requestBudgets = mockGet.mock.calls.map((call) => (call[1] as { timeout: number }).timeout);
    expect(Math.min(...requestBudgets)).toBeLessThan(15_000);
    expect(mockGet).toHaveBeenCalledWith(
      expect.stringContaining('stuck-container'),
      expect.objectContaining({ timeout: 15_000 }),
    );
  });

  it('keeps polling through a request timeout instead of aborting on the first one', async () => {
    mockPost.mockResolvedValue({ data: { id: 'slow-container' } });
    mockGet.mockRejectedValue({ isAxiosError: true, code: 'ECONNABORTED', message: 'timeout of 15000ms exceeded' });

    const service = new InstagramService();
    const publish = service
      .publishMedia('user', 'tok', 'cap', 'https://example.com/vid.mp4', true)
      .catch((caught: unknown) => caught);

    await vi.advanceTimersByTimeAsync(DEADLINE_MS + 60_000);
    const error = await publish;

    expect(error).toBeInstanceOf(InstagramApiError);
    expect((error as InstagramApiError).message).toContain('Timed out waiting for media processing');
    expect(mockGet.mock.calls.length).toBeGreaterThan(1);
  });

  it('aborts on the first hard API error instead of retrying it', async () => {
    mockPost.mockResolvedValue({ data: { id: 'rejected-container' } });
    mockGet.mockRejectedValue({
      isAxiosError: true,
      message: 'Request failed with status code 400',
      response: { status: 400, data: { error: { message: 'bad request' } } },
    });

    const service = new InstagramService();
    const error = await service
      .publishMedia('user', 'tok', 'cap', 'https://example.com/vid.mp4', true)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(InstagramApiError);
    expect((error as InstagramApiError).message).toContain('bad request');
    expect(mockGet.mock.calls).toHaveLength(1);
  });

  it('keeps polling while the container is still processing, then publishes once it finishes', async () => {
    mockPost
      .mockResolvedValueOnce({ data: { id: 'slow-container' } })
      .mockResolvedValueOnce({ data: { id: 'published-1' } });
    mockGet
      .mockResolvedValueOnce({ data: { status_code: 'IN_PROGRESS' } })
      .mockResolvedValueOnce({ data: { status_code: 'FINISHED' } })
      .mockResolvedValueOnce({ data: { permalink: 'https://instagram.com/p/abc' } });

    const service = new InstagramService();
    const publish = service
      .publishMedia('user', 'tok', 'cap', 'https://example.com/vid.mp4', true)
      .catch((caught: unknown) => caught);

    await vi.advanceTimersByTimeAsync(10_000);
    const result = await publish;

    expect(result).toMatchObject({
      mediaId: 'slow-container',
      postId: 'published-1',
      permalink: 'https://instagram.com/p/abc',
    });
  });
});
