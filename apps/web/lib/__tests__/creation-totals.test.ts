import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { attachCreationTotal } from '@/lib/creation-totals';
import { attachApiErrorProperties } from '@/lib/api-error-reporting';
import { logger } from '@/lib/logger';

vi.mock('@/lib/api-error-reporting', () => ({
  attachApiErrorProperties: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn() },
}));

function fakeSupabase(result: { count: number | null; error: unknown }) {
  const eq = vi.fn(async () => result);
  const select = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ select }));
  return { client: { from } as unknown as SupabaseClient, from, select, eq };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('lib/creation-totals', () => {
  it('attaches the current personas total and person property after creation', async () => {
    const { client, from, select, eq } = fakeSupabase({ count: 3, error: null });
    const response = { status: 200 };
    await attachCreationTotal(response, client, 'personas', 'personas_total', 'user-1');
    expect(from).toHaveBeenCalledWith('personas');
    expect(select).toHaveBeenCalledWith('id', { count: 'exact', head: true });
    expect(eq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(attachApiErrorProperties).toHaveBeenCalledWith(response, {
      personas_total: 3,
      $set: { personas_total: 3 },
    });
  });

  it('attaches the current posts total, person property and batch size after a batch', async () => {
    const { client, from } = fakeSupabase({ count: 12, error: null });
    const response = { status: 200 };
    await attachCreationTotal(response, client, 'scheduled_posts', 'posts_total', 'user-1', 4);
    expect(from).toHaveBeenCalledWith('scheduled_posts');
    expect(attachApiErrorProperties).toHaveBeenCalledWith(response, {
      posts_total: 12,
      $set: { posts_total: 12 },
      posts_batch_size: 4,
    });
  });

  it('omits the total and logs when the count query fails', async () => {
    const failure = { message: 'count down' };
    const { client } = fakeSupabase({ count: null, error: failure });
    await expect(
      attachCreationTotal({ status: 200 }, client, 'personas', 'personas_total', 'user-1'),
    ).resolves.toBeUndefined();
    expect(attachApiErrorProperties).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith('[creation-totals] count failed', failure);
  });

  it('omits the total when the count is missing', async () => {
    const { client } = fakeSupabase({ count: null, error: null });
    await attachCreationTotal({ status: 200 }, client, 'scheduled_posts', 'posts_total', 'user-1', 1);
    expect(attachApiErrorProperties).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('omits the total and logs when the count query throws', async () => {
    const failure = new Error('db down');
    const client = {
      from: vi.fn(() => {
        throw failure;
      }),
    } as unknown as SupabaseClient;
    await expect(
      attachCreationTotal({ status: 201 }, client, 'scheduled_posts', 'posts_total', 'user-1', 1),
    ).resolves.toBeUndefined();
    expect(attachApiErrorProperties).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith('[creation-totals] count failed', failure);
  });
});
