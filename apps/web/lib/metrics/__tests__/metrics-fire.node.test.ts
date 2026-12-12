import { describe, expect, it, vi } from 'vitest';
import { answerMetricsFire, type MetricsClaim, type MetricsFireDeps } from '../metrics-fire';
import type { MetricsAlarmResult } from '@/lib/dispatch/metrics-dispatch';

const USER = '00000000-0000-4000-8000-0000000000aa';

function deps(claim: MetricsClaim, rearm: MetricsAlarmResult | 'interval' = 'scheduled'): MetricsFireDeps {
  return {
    claim: vi.fn(async () => claim),
    collect: vi.fn(async () => ({ checked: 3, recorded: 5, errors: [], truncated: false })),
    rearm: vi.fn(async () => rearm),
    flush: vi.fn(async () => undefined),
    logger: { warn: vi.fn(), error: vi.fn() },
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
      expect.objectContaining({ userId: USER }),
    );
  });

  it('logs a failed collection instead of rejecting the response the route already sent', async () => {
    const d = deps({ outcome: 'claimed' });
    vi.mocked(d.collect).mockRejectedValue(new Error('db down'));
    const answer = await answerMetricsFire(d, USER, 4);
    if (answer.status !== 202) throw new Error('expected a claim');
    await expect(answer.work()).resolves.toBeUndefined();
    expect(d.rearm).not.toHaveBeenCalled();
    expect(d.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('metrics collection failed'),
      expect.any(Error),
      { userId: USER },
    );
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
