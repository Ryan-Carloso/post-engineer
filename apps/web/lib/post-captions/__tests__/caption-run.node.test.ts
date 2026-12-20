import { describe, expect, it, vi } from 'vitest';
import type { CaptionProbeResult, CaptionTrack } from '@/lib/youtube-captions';
import { collectPostCaptions, type CaptionRunDeps, type DueCaption } from '../caption-run';
import { CAPTION_PROBE_MAX_MS, CAPTIONS_PER_RUN } from '../caption-schedule';

const NOW = new Date('2026-12-20T10:00:00Z');
const HOUR = 3_600_000;
const VIDEO = 'abcdefghijk';
const TRACK: CaptionTrack = {
  id: 'track-1',
  language: 'pt',
  trackKind: 'asr',
  status: 'serving',
  lastUpdated: '2026-12-18T10:00:00Z',
  isDraft: false,
};
const SRT = '1\n00:00:00,000 --> 00:00:02,000\nOlá pessoal, hoje é dia!\n';

function due(overrides: Partial<DueCaption> = {}): DueCaption {
  return {
    postId: 'post-1',
    publishOutcomes: [
      { provider: 'instagram', status: 'published', accountId: 'ig', postId: 'm' },
      { provider: 'youtube', status: 'published', accountId: 'UC-a', videoUrl: `https://youtu.be/${VIDEO}` },
    ],
    attempts: 0,
    script: null,
    ...overrides,
  };
}

function deps(posts: DueCaption[], probe: CaptionProbeResult = { kind: 'ok', tracks: [TRACK], track: TRACK, format: 'srt', text: SRT }): CaptionRunDeps {
  return {
    purge: vi.fn(async () => 2),
    listDue: vi.fn(async () => posts),
    takeBudget: vi.fn(async () => true),
    resolveTarget: vi.fn(async (target) => target),
    probe: vi.fn(async () => probe),
    save: vi.fn(async () => undefined),
    now: () => NOW,
    deadline: new Date(NOW.getTime() + 10 * CAPTION_PROBE_MAX_MS),
    logger: { warn: vi.fn() },
  };
}

describe('collectPostCaptions', () => {
  it('purges expired text, then fetches and stores a due caption with its script match', async () => {
    const d = deps([due({ script: { hook: 'Olá pessoal', body: 'hoje é dia de treino' } })]);
    expect(await collectPostCaptions(d)).toEqual({ purged: 2, saved: 1, deferred: 0, errors: 0 });
    expect(d.purge).toHaveBeenCalledWith(NOW);
    expect(d.listDue).toHaveBeenCalledWith(NOW, CAPTIONS_PER_RUN);
    expect(d.probe).toHaveBeenCalledWith({ provider: 'youtube', accountId: 'UC-a', externalId: VIDEO });
    expect(d.save).toHaveBeenCalledWith({
      postId: 'post-1',
      videoId: VIDEO,
      status: 'ok',
      attempts: 1,
      nextAttemptAt: null,
      fetched: {
        trackId: 'track-1',
        language: 'pt',
        fetchedAt: NOW,
        rawText: SRT,
        textPurgeAfter: new Date('2027-01-18T10:00:00Z'),
        charCount: Array.from(SRT).length,
        scriptSimilarity: 0.714,
        scriptMismatch: false,
      },
    });
  });

  it('stores no script match for a post without a script', async () => {
    const d = deps([due()]);
    await collectPostCaptions(d);
    expect(d.save).toHaveBeenCalledWith(expect.objectContaining({
      fetched: expect.objectContaining({ scriptSimilarity: null, scriptMismatch: null }),
    }));
  });

  it('marks a caption that differs from the script', async () => {
    const d = deps([due({ script: { hook: 'Receita de bolo', body: 'farinha ovos açúcar' } })]);
    await collectPostCaptions(d);
    expect(d.save).toHaveBeenCalledWith(expect.objectContaining({
      fetched: expect.objectContaining({ scriptSimilarity: 0, scriptMismatch: true }),
    }));
  });

  it('schedules a retry with backoff when the caption is not ready', async () => {
    const d = deps([due({ attempts: 2 })], { kind: 'not_ready', tracks: [] });
    await collectPostCaptions(d);
    expect(d.save).toHaveBeenCalledWith({
      postId: 'post-1',
      videoId: VIDEO,
      status: 'not_ready',
      attempts: 3,
      nextAttemptAt: new Date(NOW.getTime() + 96 * HOUR),
      fetched: null,
    });
  });

  it('stores a final failure without a retry', async () => {
    const d = deps([due()], { kind: 'scope_missing' });
    await collectPostCaptions(d);
    expect(d.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'scope_missing', nextAttemptAt: null }));
  });

  it('records a video whose channel is no longer connected as not found', async () => {
    const d = deps([due()]);
    vi.mocked(d.resolveTarget).mockResolvedValue(null);
    await collectPostCaptions(d);
    expect(d.probe).not.toHaveBeenCalled();
    expect(d.save).toHaveBeenCalledWith(expect.objectContaining({ status: 'not_found', nextAttemptAt: null }));
  });

  it('records an unclassified error as failed, retries it later and logs no remote text', async () => {
    const d = deps([due()]);
    vi.mocked(d.probe).mockRejectedValue(Object.assign(new Error('remote says secret'), { response: { status: 500 } }));
    await collectPostCaptions(d);
    expect(d.save).toHaveBeenCalledWith(expect.objectContaining({
      status: 'failed',
      attempts: 1,
      nextAttemptAt: new Date(NOW.getTime() + 24 * HOUR),
    }));
    expect(d.logger.warn).toHaveBeenCalledWith(expect.stringContaining('caption probe failed'), { postId: 'post-1', status: 500 });
    expect(JSON.stringify(vi.mocked(d.logger.warn).mock.calls)).not.toContain('remote says secret');
  });

  it('leaves the rest due for the next run once the day budget is spent', async () => {
    const d = deps([due({ postId: 'a' }), due({ postId: 'b' }), due({ postId: 'c' })]);
    vi.mocked(d.takeBudget).mockResolvedValueOnce(true).mockResolvedValue(false);
    expect(await collectPostCaptions(d)).toMatchObject({ saved: 1, deferred: 2 });
    expect(d.probe).toHaveBeenCalledTimes(1);
    expect(d.save).toHaveBeenCalledTimes(1);
  });

  it('treats an unreadable budget as spent', async () => {
    const d = deps([due()]);
    vi.mocked(d.takeBudget).mockRejectedValue(new Error('db down'));
    expect(await collectPostCaptions(d)).toMatchObject({ saved: 0, deferred: 1 });
    expect(d.probe).not.toHaveBeenCalled();
  });

  it('starts no probe that could run past the deadline', async () => {
    const d = { ...deps([due()]), deadline: new Date(NOW.getTime() + CAPTION_PROBE_MAX_MS - 1) };
    expect(await collectPostCaptions(d)).toMatchObject({ saved: 0, deferred: 1 });
    expect(d.takeBudget).not.toHaveBeenCalled();
  });

  it('skips a post without a YouTube video id without spending budget', async () => {
    const d = deps([due({ publishOutcomes: [{ provider: 'youtube', status: 'published', accountId: 'UC-a', videoUrl: 'https://example.com/x' }] })]);
    expect(await collectPostCaptions(d)).toMatchObject({ saved: 0, errors: 1 });
    expect(d.takeBudget).not.toHaveBeenCalled();
  });

  it('keeps going when the purge or a save fails', async () => {
    const d = deps([due({ postId: 'a' }), due({ postId: 'b' })]);
    vi.mocked(d.purge).mockRejectedValue(new Error('purge down'));
    vi.mocked(d.save).mockRejectedValueOnce(new Error('write down'));
    expect(await collectPostCaptions(d)).toEqual({ purged: 0, saved: 1, deferred: 0, errors: 2 });
  });
});
