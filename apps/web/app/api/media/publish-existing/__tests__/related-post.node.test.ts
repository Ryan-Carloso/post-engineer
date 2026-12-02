import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { logger } from '@/lib/logger';
import { checkRelatedPost } from '../related-post';

interface Result {
  data: Record<string, unknown> | null;
  error: { message: string } | null;
}

function client(tables: Record<string, Result>) {
  const reads: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
  const supabase = {
    from(table: string) {
      const read = { table, filters: [] as Array<[string, unknown]> };
      reads.push(read);
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          read.filters.push([column, value]);
          return chain;
        },
        maybeSingle: async () => tables[table] ?? { data: null, error: null },
      };
      return chain;
    },
  };
  return { supabase: supabase as never, reads };
}

const LONG_ID = '11111111-1111-4111-8111-111111111111';
const query = { relatedPostId: LONG_ID, userId: 'user-1', personaScope: null };
const ownSlot: Result = { data: { id: LONG_ID, schedule_id: 'sched-1' }, error: null };
const youtubeSchedule: Result = { data: { persona_id: 'persona-1', providers: ['youtube', 'bluesky'] }, error: null };

describe('checkRelatedPost', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('accepts the caller own slot that publishes to YouTube', async () => {
    const { supabase, reads } = client({ scheduled_posts: ownSlot, schedules: youtubeSchedule });
    expect(await checkRelatedPost(supabase, query)).toBe('ok');
    expect(reads[0]).toEqual({
      table: 'scheduled_posts',
      filters: [['id', LONG_ID], ['user_id', 'user-1']],
    });
  });

  it('treats a slot that belongs to someone else as not found', async () => {
    const { supabase } = client({ scheduled_posts: { data: null, error: null } });
    expect(await checkRelatedPost(supabase, query)).toBe('not_found');
  });

  it('rejects a slot whose schedule does not publish to YouTube', async () => {
    const { supabase } = client({
      scheduled_posts: ownSlot,
      schedules: { data: { persona_id: 'persona-1', providers: ['bluesky'] }, error: null },
    });
    expect(await checkRelatedPost(supabase, query)).toBe('not_youtube');
  });

  it('treats a slot of a persona outside the key scope as not found', async () => {
    const { supabase } = client({ scheduled_posts: ownSlot, schedules: youtubeSchedule });
    expect(await checkRelatedPost(supabase, { ...query, personaScope: ['persona-2'] })).toBe('not_found');
  });

  it('accepts a slot of a persona inside the key scope', async () => {
    const { supabase } = client({ scheduled_posts: ownSlot, schedules: youtubeSchedule });
    expect(await checkRelatedPost(supabase, { ...query, personaScope: ['persona-1'] })).toBe('ok');
  });

  it('treats a missing schedule as not found', async () => {
    const { supabase } = client({ scheduled_posts: ownSlot, schedules: { data: null, error: null } });
    expect(await checkRelatedPost(supabase, query)).toBe('not_found');
  });

  it('logs and reports an error when the slot read fails', async () => {
    const { supabase } = client({ scheduled_posts: { data: null, error: { message: 'db down' } } });
    expect(await checkRelatedPost(supabase, query)).toBe('error');
    expect(logger.error).toHaveBeenCalledWith(
      '[related-post] slot lookup failed',
      { message: 'db down' },
      { relatedPostId: LONG_ID },
    );
  });

  it('logs and reports an error when the schedule read fails', async () => {
    const { supabase } = client({ scheduled_posts: ownSlot, schedules: { data: null, error: { message: 'db down' } } });
    expect(await checkRelatedPost(supabase, query)).toBe('error');
    expect(logger.error).toHaveBeenCalledWith(
      '[related-post] schedule lookup failed',
      { message: 'db down' },
      { relatedPostId: LONG_ID },
    );
  });
});
