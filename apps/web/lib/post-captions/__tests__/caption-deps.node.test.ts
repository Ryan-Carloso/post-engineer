import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/upload/handlers', () => ({ getAuthenticatedClient: vi.fn() }));
vi.mock('@/lib/metrics/youtube-account-resolution', () => ({ resolveYouTubeMetricsTarget: vi.fn() }));
vi.mock('@/lib/rate-limit-shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit-shared')>()),
  postgresWindowCounter: vi.fn(),
}));
vi.mock('../caption-run', () => ({ collectPostCaptions: vi.fn() }));
vi.mock('../caption-store', () => ({ createPostCaptionStore: vi.fn(() => ({})) }));

import { postgresWindowCounter } from '@/lib/rate-limit-shared';
import { YOUTUBE_USER_DAILY_LIMITS } from '@/lib/youtube-user-limits';
import { collectUserCaptions } from '../caption-deps';
import { collectPostCaptions } from '../caption-run';

const NOW = new Date('2026-12-31T10:00:00Z');

async function budgetOf(userId: string): Promise<boolean> {
  await collectUserCaptions({} as never, userId, NOW);
  const call = vi.mocked(collectPostCaptions).mock.lastCall;
  if (call === undefined) throw new Error('the caption run did not start');
  return call[0].takeBudget(NOW);
}

describe('the caption budget of a user', () => {
  const counts = new Map<string, number>();

  beforeEach(() => {
    counts.clear();
    vi.mocked(postgresWindowCounter).mockImplementation(async (key) => {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { count, windowEndsAt: NOW.getTime() + 1 };
    });
  });

  it('stops one user before the budget of the app is touched, and another user goes on', async () => {
    for (let used = 0; used < YOUTUBE_USER_DAILY_LIMITS.caption; used += 1) expect(await budgetOf('user-1')).toBe(true);
    expect(await budgetOf('user-1')).toBe(false);
    expect(counts.get('youtube-captions:2026-12-31')).toBe(YOUTUBE_USER_DAILY_LIMITS.caption);
    expect(await budgetOf('user-2')).toBe(true);
  });
});
