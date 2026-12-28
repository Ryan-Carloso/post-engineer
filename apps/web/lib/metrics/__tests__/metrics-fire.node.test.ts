import { describe, expect, it, vi } from 'vitest';
import {
  answerMetricsFire,
  USER_CAPTIONS_BUDGET_MS,
  USER_FIRE_DEADLINE_MS,
  type MetricsClaim,
  type MetricsFireDeps,
} from '../metrics-fire';
import type { MetricsAlarmResult } from '@/lib/dispatch/metrics-dispatch';

const USER = '00000000-0000-4000-8000-0000000000aa';

function deps(claim: MetricsClaim, rearm: MetricsAlarmResult | 'interval' = 'scheduled'): MetricsFireDeps {
  return {
    claim: vi.fn(async () => claim),
    purgeCaptionText: vi.fn(async () => 0),
    snapshotDay: vi.fn(async () => 4),
    collect: vi.fn(async () => ({ checked: 3, recorded: 5, errors: [], truncated: false })),
    collectCaptions: vi.fn(async () => ({ saved: 1, deferred: 0, errors: 0 })),
    evaluateExperiments: vi.fn(async () => ({ running: 1, finished: 0, errors: 0, deferred: 0 })),
    rearm: vi.fn(async () => rearm),
    flush: vi.fn(async () => undefined),
    logger: { warn: vi.fn(), error: vi.fn() },
    now: () => new Date(1_000_000),
  };
}

describe('answerMetricsFire', () => {
  it('claims, answers at once and leaves the whole collection to the caller', async () => {
    const d = deps({ outcome: 'claimed' });
    const answer = await answerMetricsFire(d, USER, 4);
    expect(answer).toMatchObject({ status: 202, outcome: 'claimed' });
    expect(d.claim).toHaveBeenCalledWith(USER, 4);
    expect(d.collect).not.toHaveBeenCalled();
    expect(d.flush).not.toHaveBeenCalled();
    expect(d.rearm).not.toHaveBeenCalled();
  });

  it('collects for that user, then re-arms with the fire recorded', async () => {
    const d = deps({ outcome: 'claimed' });
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(d.collect).toHaveBeenCalledWith(USER);
    expect(d.flush).toHaveBeenCalled();
    expect(d.rearm).toHaveBeenCalledWith(USER, true);
    expect(vi.mocked(d.collect).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(d.rearm).mock.invocationCallOrder[0]);
  });

  it('stores the views of the day first, and a failed read stops nothing else', async () => {
    const d = deps({ outcome: 'claimed' });
    vi.mocked(d.snapshotDay).mockRejectedValue(new Error('db down'));
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(vi.mocked(d.snapshotDay).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(d.collect).mock.invocationCallOrder[0]);
    expect(d.logger.error).toHaveBeenCalledWith(expect.stringContaining('daily views not stored'), expect.any(Error), { user_id: USER });
    expect(d.rearm).toHaveBeenCalledWith(USER, true);
  });

  it('accepts a cancel as the next alarm when no mark is left', async () => {
    const d = deps({ outcome: 'claimed' }, 'cancelled');
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await expect(answer.work()).resolves.toBeUndefined();
  });

  it('warns, without changing the answer, when the next alarm cannot be set after the claim', async () => {
    const d = deps({ outcome: 'claimed' }, 'failed');
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(d.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('next metrics alarm not set'),
      expect.objectContaining({ user_id: USER }),
    );
  });

  it('logs a failed collection instead of rejecting the response the route already sent, and still re-arms', async () => {
    const d = deps({ outcome: 'claimed' });
    vi.mocked(d.collect).mockRejectedValue(new Error('db down'));
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await expect(answer.work()).resolves.toBeUndefined();
    expect(d.rearm).toHaveBeenCalledWith(USER, true);
    expect(d.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('metrics collection failed'),
      expect.any(Error),
      { user_id: USER },
    );
  });

  it('purges expired caption text of every user before collecting metrics', async () => {
    const d = deps({ outcome: 'claimed' });
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(d.purgeCaptionText).toHaveBeenCalledWith(new Date(1_000_000));
    expect(vi.mocked(d.purgeCaptionText).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(d.collect).mock.invocationCallOrder[0],
    );
  });

  it('collects metrics and captions and re-arms when the purge fails', async () => {
    const d = deps({ outcome: 'claimed' });
    vi.mocked(d.purgeCaptionText).mockRejectedValue(new Error('purge down'));
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await expect(answer.work()).resolves.toBeUndefined();
    expect(d.collect).toHaveBeenCalledWith(USER);
    expect(d.collectCaptions).toHaveBeenCalledTimes(1);
    expect(d.rearm).toHaveBeenCalledWith(USER, true);
    expect(d.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('expired caption text not purged'),
      expect.any(Error),
      { user_id: USER },
    );
  });

  it('collects captions after metrics and plans the alarm once after both', async () => {
    const d = deps({ outcome: 'claimed' });
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(d.rearm).toHaveBeenCalledTimes(1);
    expect(vi.mocked(d.collect).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(d.collectCaptions).mock.invocationCallOrder[0],
    );
    expect(vi.mocked(d.collectCaptions).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(d.rearm).mock.invocationCallOrder[0],
    );
    expect(d.logger.warn).not.toHaveBeenCalled();
  });

  it('gives captions their budget from the end of the metrics collection', async () => {
    let clock = 1_000_000;
    const d = { ...deps({ outcome: 'claimed' }), now: () => new Date(clock) };
    vi.mocked(d.collect).mockImplementation(async () => {
      clock += 30_000;
      return { checked: 3, recorded: 5, errors: [], truncated: false };
    });
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(d.collectCaptions).toHaveBeenCalledWith(USER, new Date(1_030_000 + USER_CAPTIONS_BUDGET_MS));
  });

  it('never lets the caption deadline pass the route time limit', async () => {
    let clock = 1_000_000;
    const d = { ...deps({ outcome: 'claimed' }), now: () => new Date(clock) };
    vi.mocked(d.collect).mockImplementation(async () => {
      clock += USER_FIRE_DEADLINE_MS - 10_000;
      return { checked: 3, recorded: 5, errors: [], truncated: false };
    });
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(d.collectCaptions).toHaveBeenCalledWith(USER, new Date(1_000_000 + USER_FIRE_DEADLINE_MS));
  });

  it('logs a re-arm that throws instead of rejecting', async () => {
    const d = deps({ outcome: 'claimed' });
    vi.mocked(d.rearm).mockRejectedValue(new Error('planner down'));
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await expect(answer.work()).resolves.toBeUndefined();
    expect(d.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('next metrics alarm not set after the fire'),
      expect.any(Error),
      { user_id: USER },
    );
  });

  it('keeps metrics and the next alarm when caption collection fails', async () => {
    const d = deps({ outcome: 'claimed' });
    vi.mocked(d.collectCaptions).mockRejectedValue(new Error('captions down'));
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await expect(answer.work()).resolves.toBeUndefined();
    expect(d.collect).toHaveBeenCalledWith(USER);
    expect(d.rearm).toHaveBeenCalledWith(USER, true);
    expect(d.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('caption collection failed'),
      expect.any(Error),
      { user_id: USER },
    );
  });

  it('evaluates tests after captions and before the next alarm', async () => {
    const d = deps({ outcome: 'claimed' });
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(d.evaluateExperiments).toHaveBeenCalledWith(USER, expect.any(Date));
    const evaluated = vi.mocked(d.evaluateExperiments).mock.invocationCallOrder[0];
    expect(vi.mocked(d.collectCaptions).mock.invocationCallOrder[0]).toBeLessThan(evaluated);
    expect(evaluated).toBeLessThan(vi.mocked(d.rearm).mock.invocationCallOrder[0]);
  });

  it('keeps metrics, captions and the next alarm when test evaluation fails', async () => {
    const d = deps({ outcome: 'claimed' });
    vi.mocked(d.evaluateExperiments).mockRejectedValue(new Error('tests down'));
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await expect(answer.work()).resolves.toBeUndefined();
    expect(d.collect).toHaveBeenCalledWith(USER);
    expect(d.collectCaptions).toHaveBeenCalledTimes(1);
    expect(d.rearm).toHaveBeenCalledWith(USER, true);
    expect(d.logger.error).toHaveBeenCalledWith(expect.stringContaining('test evaluation failed'), expect.any(Error), { user_id: USER });
  });

  it('warns with the counts when some tests were not evaluated', async () => {
    const d = deps({ outcome: 'claimed' });
    vi.mocked(d.evaluateExperiments).mockResolvedValue({ running: 2, finished: 1, errors: 1, deferred: 0 });
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(d.logger.warn).toHaveBeenCalledWith(expect.stringContaining('tests were not evaluated'), {
      user_id: USER,
      running: 2,
      finished: 1,
      errors: 1,
      deferred: 0,
    });
  });

  it('still collects captions when the metrics collection failed', async () => {
    const d = deps({ outcome: 'claimed' });
    vi.mocked(d.collect).mockRejectedValue(new Error('db down'));
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(d.collectCaptions).toHaveBeenCalledTimes(1);
  });

  it('warns with the counts when some captions were not collected', async () => {
    const d = deps({ outcome: 'claimed' });
    vi.mocked(d.collectCaptions).mockResolvedValue({ saved: 1, deferred: 0, errors: 1 });
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await answer.work();
    expect(d.logger.warn).toHaveBeenCalledWith(expect.stringContaining('captions were not collected'), {
      user_id: USER,
      saved: 1,
      deferred: 0,
      errors: 1,
    });
  });

  it('treats a second delivery of the same fire as a no-op once the claim is taken', async () => {
    const d = deps({ outcome: 'stale', confirmed: false });
    expect(await answerMetricsFire(d, USER, 4)).toEqual({ status: 200, outcome: 'rearmed' });
    expect(d.rearm).toHaveBeenCalledWith(USER, false);
    expect(d.collect).not.toHaveBeenCalled();
  });

  it('ignores an older fire once a newer alarm is confirmed', async () => {
    const d = deps({ outcome: 'stale', confirmed: true });
    expect(await answerMetricsFire(d, USER, 5)).toEqual({ status: 200, outcome: 'stale' });
    expect(d.collect).not.toHaveBeenCalled();
    expect(d.rearm).not.toHaveBeenCalled();
  });

  it('answers 503 so the Worker retries when the repair cannot set the alarm', async () => {
    const d = deps({ outcome: 'stale', confirmed: false }, 'failed');
    expect(await answerMetricsFire(d, USER, 5)).toEqual({ status: 503, outcome: 'rearm_failed' });
  });

  it('does nothing for a user that is gone', async () => {
    const d = deps({ outcome: 'missing' });
    expect(await answerMetricsFire(d, USER, 1)).toEqual({ status: 200, outcome: 'missing' });
    expect(d.collect).not.toHaveBeenCalled();
  });
});
