import { describe, expect, it, vi } from 'vitest';
import { answerMetricsFire, type MetricsAlarmState, type MetricsFireDeps } from '../metrics-fire';
import type { MetricsAlarmResult } from '@/lib/dispatch/metrics-dispatch';

const USER = '00000000-0000-4000-8000-0000000000aa';

function deps(state: MetricsAlarmState | null, rearm: MetricsAlarmResult | 'interval' = 'scheduled'): MetricsFireDeps {
  return {
    readAlarmState: vi.fn(async () => state),
    collect: vi.fn(async () => ({ checked: 3, recorded: 5, errors: [], truncated: false })),
    rearm: vi.fn(async () => rearm),
    flush: vi.fn(async () => undefined),
  };
}

describe('answerMetricsFire', () => {
  it('collects for that user, then re-arms with the fire recorded', async () => {
    const d = deps({ version: 4, confirmed: true });
    expect(await answerMetricsFire(d, USER, 4)).toEqual({
      status: 200, outcome: 'collected', checked: 3, recorded: 5, truncated: false,
    });
    expect(d.collect).toHaveBeenCalledWith(USER);
    expect(d.flush).toHaveBeenCalled();
    expect(d.rearm).toHaveBeenCalledWith(USER, true);
    expect(vi.mocked(d.collect).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(d.rearm).mock.invocationCallOrder[0]);
  });

  it('accepts a cancel as the next alarm when no mark is left', async () => {
    const d = deps({ version: 4, confirmed: true }, 'cancelled');
    expect((await answerMetricsFire(d, USER, 4)).outcome).toBe('collected');
  });

  it('answers 503 so the Worker retries when the next alarm cannot be set', async () => {
    const d = deps({ version: 4, confirmed: true }, 'failed');
    expect(await answerMetricsFire(d, USER, 4)).toMatchObject({ status: 503, outcome: 'rearm_failed', recorded: 5 });
  });

  it('ignores an older fire once a newer alarm is confirmed', async () => {
    const d = deps({ version: 6, confirmed: true });
    expect(await answerMetricsFire(d, USER, 5)).toEqual({ status: 200, outcome: 'stale' });
    expect(d.collect).not.toHaveBeenCalled();
    expect(d.rearm).not.toHaveBeenCalled();
  });

  it('repairs an unconfirmed newer alarm without collecting', async () => {
    const d = deps({ version: 6, confirmed: false });
    expect(await answerMetricsFire(d, USER, 5)).toEqual({ status: 200, outcome: 'rearmed' });
    expect(d.rearm).toHaveBeenCalledWith(USER, false);
    expect(d.collect).not.toHaveBeenCalled();
    const failing = deps({ version: 6, confirmed: false }, 'failed');
    expect(await answerMetricsFire(failing, USER, 5)).toEqual({ status: 503, outcome: 'rearm_failed' });
  });

  it('does nothing for a user that is gone', async () => {
    const d = deps(null);
    expect(await answerMetricsFire(d, USER, 1)).toEqual({ status: 200, outcome: 'missing' });
    expect(d.collect).not.toHaveBeenCalled();
  });
});
