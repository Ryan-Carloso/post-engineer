import { describe, expect, it } from 'vitest';

import { postsTableFake, type FakeRow } from '@/test/posts-table-fake';

const SCHEDULE = { id: 'sched-1', persona_id: 'persona-1' };
const POSTS: FakeRow[] = [
  { id: 'a', schedule_id: 'sched-1', status: 'published', publish_outcomes: [{ provider: 'youtube', status: 'published' }] },
  { id: 'b', schedule_id: 'sched-1', status: 'failed', publish_outcomes: [{ provider: 'bluesky', status: 'failed' }] },
  { id: 'c', schedule_id: 'missing', status: 'ready', publish_outcomes: [] },
];

function fake() {
  return postsTableFake({ posts: POSTS, schedules: [SCHEDULE] });
}

describe('postsTableFake or() filters', () => {
  it('matches is.null against the view persona column', async () => {
    const { data, error } = await fake()
      .from('scheduled_posts_by_persona')
      .select('id, persona_id')
      .or('persona_id.is.null,persona_id.in.(nobody)');
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it('matches in.(...) against the view persona column', async () => {
    const { data } = await fake()
      .from('scheduled_posts_by_persona')
      .select('id, persona_id')
      .or('persona_id.in.(persona-1)');
    expect(data?.map((row) => row.id)).toEqual(['a', 'b']);
  });

  it('matches cs containment with commas inside the json operand', async () => {
    const { data } = await fake()
      .from('scheduled_posts')
      .select('id')
      .or('publish_outcomes.cs.[{"provider":"bluesky","status":"failed"}]');
    expect(data?.map((row) => row.id)).toEqual(['b']);
  });

  it('throws on a filter shape it does not support', () => {
    expect(() => fake().from('scheduled_posts').select('id').or('id.eq.a')).toThrow('unsupported filter');
    expect(() => fake().from('scheduled_posts').select('id').or('not-a-filter')).toThrow('unsupported filter');
  });
});

describe('postsTableFake guards', () => {
  it('throws on an unknown table', () => {
    expect(() => fake().from('nope')).toThrow('unknown table');
  });

  it('errors when the view is asked for a column the migration does not expose', async () => {
    const { data, error } = await fake().from('scheduled_posts_by_persona').select('id, not_a_view_column');
    expect(data).toBeNull();
    expect(error?.message).toContain('not_a_view_column');
  });

  it('errors when an in() list would overflow the request URL', async () => {
    const ids = Array.from({ length: 401 }, (_, index) => `id-${index}`);
    const { error } = await fake().from('scheduled_posts').select('id').in('id', ids);
    expect(error?.message).toBe('request URL too long');
  });

  it('contains() matches json containment and misses non-array values', async () => {
    const hit = await fake()
      .from('scheduled_posts')
      .select('id')
      .contains('publish_outcomes', '[{"provider":"youtube"}]');
    expect(hit.data?.map((row) => row.id)).toEqual(['a']);
    const miss = await fake().from('scheduled_posts').select('id').contains('status', '[{"provider":"youtube"}]');
    expect(miss.data).toEqual([]);
  });

  it('drops posts whose schedule is unknown from the view', async () => {
    const { data } = await fake().from('scheduled_posts_by_persona').select('id, persona_id');
    expect(data?.map((row) => row.id)).toEqual(['a', 'b']);
  });
});
