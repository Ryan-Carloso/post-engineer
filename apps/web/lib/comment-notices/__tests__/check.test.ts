import { describe, expect, it, vi } from 'vitest';
import type { LiveTarget } from '@/lib/metrics/live-counts';
import { checkComments, countFresh, type CommentCheckDeps, type CommentWatch } from '../check';

const NOW = new Date('2030-06-15T12:00:00.000Z');
const SEEN = '2030-06-14T12:00:00.000Z';

function target(provider: LiveTarget['provider'], externalId: string, accountId = 'a1'): LiveTarget {
  return { provider, externalId, accountId, postId: `post-${externalId}`, personaId: null, publishedAt: SEEN };
}

function watch(provider: string, externalId: string, newCount = 0): CommentWatch {
  return { id: `w-${externalId}`, provider, externalId, seenAt: SEEN, newCount };
}

function deps(targets: LiveTarget[], watches: CommentWatch[], overrides: Partial<CommentCheckDeps> = {}) {
  return {
    claim: vi.fn(async () => ({ previous: null })),
    listTargets: vi.fn(async () => targets),
    watch: vi.fn(async () => watches),
    readYouTube: vi.fn(async () => []),
    readBluesky: vi.fn(async () => []),
    readInstagram: vi.fn(async () => []),
    save: vi.fn(async () => undefined),
    now: () => NOW,
    logger: { warn: vi.fn() },
    ...overrides,
  } satisfies CommentCheckDeps;
}

describe('countFresh', () => {
  it('counts only this post and only what came after the last look', () => {
    const comments = [
      { externalId: 'v1', at: SEEN },
      { externalId: 'v1', at: '2030-06-14T13:00:00Z' },
      { externalId: 'v1', at: '2030-06-14T15:00:00Z' },
      { externalId: 'v2', at: '2030-06-14T16:00:00Z' },
    ];
    expect(countFresh(comments, 'v1', SEEN)).toEqual({ count: 2, latestAt: '2030-06-14T15:00:00Z' });
    expect(countFresh(comments, 'v3', SEEN)).toEqual({ count: 0, latestAt: null });
  });
});

describe('checkComments', () => {
  it('reads nothing while the last check is recent', async () => {
    const run = deps([target('youtube', 'v1')], [], { claim: vi.fn(async () => null) });
    await checkComments(run, 'u1');
    expect(run.listTargets).not.toHaveBeenCalled();
    expect(run.readYouTube).not.toHaveBeenCalled();
  });

  it('spends one YouTube read per channel, however many videos it has', async () => {
    const at = '2030-06-15T09:00:00Z';
    const run = deps(
      [target('youtube', 'v1'), target('youtube', 'v2'), target('youtube', 'v3', 'a2')],
      [watch('youtube', 'v1'), watch('youtube', 'v2'), watch('youtube', 'v3')],
      { readYouTube: vi.fn(async (_user: string, channel: string) => (channel === 'a1' ? [{ externalId: 'v2', at }] : [])) },
    );
    await checkComments(run, 'u1');
    expect(run.readYouTube).toHaveBeenCalledTimes(2);
    expect(run.save).toHaveBeenCalledTimes(1);
    expect(run.save).toHaveBeenCalledWith('u1', watch('youtube', 'v2'), { count: 1, latestAt: at });
  });

  it('looks back one day on the first check and to the previous check afterwards', async () => {
    const first = deps([target('bluesky', 'b1')], []);
    await checkComments(first, 'u1');
    expect(first.watch).toHaveBeenCalledWith('u1', expect.anything(), '2030-06-14T12:00:00.000Z');
    const later = deps([target('bluesky', 'b1')], [], { claim: vi.fn(async () => ({ previous: '2030-06-10T00:00:00.000Z' })) });
    await checkComments(later, 'u1');
    expect(later.watch).toHaveBeenCalledWith('u1', expect.anything(), '2030-06-10T00:00:00.000Z');
  });

  it('keeps going when one network fails and keeps that count as it was', async () => {
    const run = deps([target('instagram', 'm1'), target('bluesky', 'b1')], [watch('instagram', 'm1', 4), watch('bluesky', 'b1', 2)], {
      readInstagram: vi.fn(async () => { throw new Error('down'); }),
    });
    await checkComments(run, 'u1');
    expect(run.save).toHaveBeenCalledTimes(1);
    expect(run.save).toHaveBeenCalledWith('u1', watch('bluesky', 'b1', 2), { count: 0, latestAt: null });
    expect(run.logger.warn).toHaveBeenCalledWith('[comment-notices] comments not read', expect.objectContaining({ provider: 'instagram', user_id: 'u1' }));
  });
});
