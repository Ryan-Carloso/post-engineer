import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('../networks', () => ({ readBlueskyComments: vi.fn(), readInstagramComments: vi.fn(), readYouTubeComments: vi.fn() }));

import { logger } from '@/lib/logger';
import type { LiveTarget } from '@/lib/metrics/live-counts';
import { commentCheckDeps, commentTargets, listCommentNotices, refreshCommentNotices } from '../store';

interface Answer { data?: unknown; error?: { message: string } | null }
interface Call { table: string; method: string; args: unknown[] }

let calls: Call[];

function client(answers: Answer[]): SupabaseClient {
  const queue = [...answers];
  const from = (table: string): unknown => {
    const answer = { data: null, error: null, ...queue.shift() };
    const chain: unknown = new Proxy({}, {
      get: (_target, method: string) => {
        if (method === 'then') return (resolve: (value: Answer) => void) => resolve(answer);
        return (...args: unknown[]) => {
          calls.push({ table, method, args });
          return chain;
        };
      },
    });
    return chain;
  };
  return { from } as unknown as SupabaseClient;
}

const argsOf = (method: string): unknown[][] => calls.filter((call) => call.method === method).map((call) => call.args);
const NOW = new Date('2030-06-15T12:00:00.000Z');

function target(provider: LiveTarget['provider'], externalId: string, accountId = 'a1'): LiveTarget {
  return { provider, externalId, accountId, postId: `p-${externalId}`, personaId: null, publishedAt: '2030-06-10T00:00:00.000Z' };
}

beforeEach(() => {
  calls = [];
  vi.clearAllMocks();
});

describe('claim', () => {
  it('skips a user checked less than an hour ago', async () => {
    const supabase = client([{ data: { comments_checked_at: '2030-06-15T11:30:00.000Z' } }]);
    expect(await commentCheckDeps(supabase).claim('u1', NOW)).toBeNull();
    expect(argsOf('update')).toEqual([]);
  });

  it('claims only against the time it read, so two tabs never both check', async () => {
    const previous = '2030-06-15T10:00:00.000Z';
    const won = client([{ data: { comments_checked_at: previous } }, { data: [{ id: 'u1' }] }]);
    expect(await commentCheckDeps(won).claim('u1', NOW)).toEqual({ previous });
    expect(argsOf('eq')).toContainEqual(['comments_checked_at', previous]);
    const lost = client([{ data: { comments_checked_at: previous } }, { data: [] }]);
    expect(await commentCheckDeps(lost).claim('u1', NOW)).toBeNull();
  });

  it('claims a user who was never checked', async () => {
    const supabase = client([{ data: { comments_checked_at: null } }, { data: [{ id: 'u1' }] }]);
    expect(await commentCheckDeps(supabase).claim('u1', NOW)).toEqual({ previous: null });
    expect(argsOf('is')).toEqual([['comments_checked_at', null]]);
  });
});

describe('watch and save', () => {
  it('starts each post at the later of its publish time and the last check', async () => {
    const supabase = client([{}, { data: [{ id: 'w1', provider: 'bluesky', external_id: 'b1', seen_at: 's', new_count: 0 }, { id: 'bad' }] }]);
    const watches = await commentCheckDeps(supabase).watch('u1', [target('bluesky', 'b1')], '2030-06-12T00:00:00.000Z');
    expect(argsOf('upsert')[0]).toEqual([
      [expect.objectContaining({ user_id: 'u1', external_id: 'b1', seen_at: '2030-06-12T00:00:00.000Z' })],
      { onConflict: 'post_id,provider,external_id', ignoreDuplicates: true },
    ]);
    expect(watches).toEqual([{ id: 'w1', provider: 'bluesky', externalId: 'b1', seenAt: 's', newCount: 0 }]);
  });

  it('never overwrites a notice the owner cleared during the check', async () => {
    const supabase = client([{}]);
    await commentCheckDeps(supabase).save('u1', { id: 'w1', provider: 'bluesky', externalId: 'b1', seenAt: 's', newCount: 0 }, { count: 2, latestAt: 'l' });
    expect(argsOf('eq')).toEqual([['user_id', 'u1'], ['id', 'w1'], ['seen_at', 's']]);
  });
});

describe('commentTargets', () => {
  it('keeps every YouTube video, the 20 newest of the others and no other network', () => {
    const many = (provider: LiveTarget['provider']): LiveTarget[] => Array.from({ length: 25 }, (_, index) => target(provider, `${provider}-${index}`));
    const picked = commentTargets([...many('youtube'), ...many('bluesky'), ...many('instagram'), ...many('linkedin'), target('youtube', 'x', 'unknown')]);
    const count = (provider: string): number => picked.filter((entry) => entry.provider === provider).length;
    expect([count('youtube'), count('bluesky'), count('instagram'), count('linkedin')]).toEqual([25, 20, 20, 0]);
  });
});

describe('listCommentNotices', () => {
  it('links each notice to its own post on the network', async () => {
    const outcomes = [
      { provider: 'youtube', accountId: 'a0', status: 'published', videoUrl: 'https://www.youtube.com/watch?v=other' },
      { provider: 'youtube', accountId: 'a1', status: 'published', videoUrl: 'https://www.youtube.com/watch?v=v1' },
    ];
    const supabase = client([{
      data: [
        { id: 'n1', post_id: 'p1', provider: 'youtube', external_id: 'v1', new_count: 3, scheduled_posts: { title: 'Video X', publish_outcomes: outcomes } },
        { id: 'n2', post_id: 'p2', provider: 'instagram', external_id: 'm1', new_count: 1, scheduled_posts: null },
        { id: 'n3', post_id: 'p3', provider: 'gone', external_id: 'g', new_count: 1, scheduled_posts: null },
      ],
    }]);
    expect(await listCommentNotices(supabase, 'u1')).toEqual([
      { id: 'n1', postId: 'p1', provider: 'youtube', title: 'Video X', count: 3, url: 'https://www.youtube.com/watch?v=v1' },
      { id: 'n2', postId: 'p2', provider: 'instagram', title: null, count: 1, url: null },
    ]);
    expect(argsOf('eq')).toEqual([['user_id', 'u1']]);
  });

  it('fails when the lookup fails', async () => {
    await expect(listCommentNotices(client([{ error: { message: 'down' } }]), 'u1')).rejects.toThrow('comment notices lookup failed');
  });
});

describe('refreshCommentNotices', () => {
  it('logs a failed check instead of hiding the notices already stored', async () => {
    await refreshCommentNotices(client([{ error: { message: 'down' } }]), 'u1');
    expect(logger.warn).toHaveBeenCalledWith('[comment-notices] check failed', expect.objectContaining({ user_id: 'u1' }));
  });
});
