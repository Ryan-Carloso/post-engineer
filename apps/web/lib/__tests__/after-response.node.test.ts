import { beforeEach, describe, expect, it, vi } from 'vitest';

const scheduled: Array<() => unknown> = [];
let inRequestScope = true;

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({
  after: (task: () => unknown) => {
    if (!inRequestScope) throw new Error('`after` was called outside a request scope.');
    scheduled.push(task);
  },
}));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn() } }));

import { logger } from '@/lib/logger';
import { runAfterResponse } from '@/lib/after-response';

beforeEach(() => {
  scheduled.length = 0;
  inRequestScope = true;
  vi.clearAllMocks();
});

describe('runAfterResponse', () => {
  it('hands the work to after() inside a request and returns before it runs', async () => {
    const work = vi.fn(async () => undefined);
    await runAfterResponse('mail', work);
    expect(work).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(1);
    await scheduled[0]();
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('gives after() the promise of the work so the response waits for it', async () => {
    let finished = false;
    await runAfterResponse('cleanup', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      finished = true;
    });
    const pending = scheduled[0]();
    expect(pending).toBeInstanceOf(Promise);
    await pending;
    expect(finished).toBe(true);
  });

  it('awaits the work when there is no request scope', async () => {
    inRequestScope = false;
    let finished = false;
    await runAfterResponse('discord', async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      finished = true;
    });
    expect(finished).toBe(true);
    expect(scheduled).toHaveLength(0);
  });

  it('logs a failure instead of throwing, in both modes', async () => {
    const boom = async () => {
      throw new Error('smtp down');
    };
    await runAfterResponse('mail', boom);
    await expect(scheduled[0]()).resolves.toBeUndefined();
    inRequestScope = false;
    await expect(runAfterResponse('mail', boom)).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith('[after-response] mail failed', expect.any(Error));
  });
});
