import { beforeEach, describe, expect, it, vi } from 'vitest';

const wakeupSet = vi.fn();
const wakeupCancel = vi.fn();
const rpc = vi.fn();
const updateEqVersion = vi.fn();

vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/dispatch/dispatch', () => ({
  defaultWakeupClient: () => ({ set: wakeupSet, cancel: wakeupCancel }),
}));
vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: () => ({
    rpc,
    from: () => ({ update: () => ({ eq: () => ({ eq: updateEqVersion }) }) }),
  }),
}));

import { syncMetricsAlarmWith, type MetricsAlarmDeps, type MetricsAlarmPlan } from '@/lib/dispatch/metrics-dispatch';
import { parseMetricsAlarmPlan, syncMetricsAlarm } from '@/lib/metrics/metrics-alarm';
import { logger } from '@/lib/logger';

const USER = '00000000-0000-4000-8000-0000000000aa';
const NOW = new Date('2030-01-01T00:00:00Z');

function harness(plan: MetricsAlarmPlan | null, failWakeup = false) {
  const confirmed: Array<[string, number]> = [];
  const planned: Array<[string, Date, boolean]> = [];
  const wakeup = {
    set: vi.fn(async () => {
      if (failWakeup) throw new Error('worker down');
    }),
    cancel: vi.fn(async () => undefined),
  };
  const warn = vi.fn();
  const deps: MetricsAlarmDeps = {
    store: {
      planMetricsAlarm: async (userId, now, fired) => {
        planned.push([userId, now, fired]);
        return plan;
      },
      confirmMetricsAlarm: async (userId, version) => {
        confirmed.push([userId, version]);
      },
    },
    wakeup,
    clock: () => NOW,
    logger: { warn },
  };
  return { deps, wakeup, confirmed, planned, warn };
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.PUBLISH_DISPATCH;
});

describe('syncMetricsAlarmWith', () => {
  it('sets the per-user alarm at the planned time with the planned version, then confirms it', async () => {
    const at = new Date('2030-01-03T08:00:00Z');
    const h = harness({ at, version: 12 });
    expect(await syncMetricsAlarmWith(h.deps, USER)).toBe('scheduled');
    expect(h.planned).toEqual([[USER, NOW, false]]);
    expect(h.wakeup.set).toHaveBeenCalledWith(`metrics:${USER}`, at, 12);
    expect(h.confirmed).toEqual([[USER, 12]]);
  });

  it('records the fire when asked, so the next alarm waits at least a day', async () => {
    const h = harness({ at: new Date('2030-01-02T00:00:00Z'), version: 3 });
    await syncMetricsAlarmWith(h.deps, USER, { fired: true });
    expect(h.planned[0]?.[2]).toBe(true);
  });

  it('cancels the alarm with the planned version when no mark is pending', async () => {
    const h = harness({ at: null, version: 5 });
    expect(await syncMetricsAlarmWith(h.deps, USER)).toBe('cancelled');
    expect(h.wakeup.cancel).toHaveBeenCalledWith(`metrics:${USER}`, 5);
    expect(h.wakeup.set).not.toHaveBeenCalled();
    expect(h.confirmed).toEqual([[USER, 5]]);
  });

  it('does nothing for a user that no longer exists', async () => {
    const h = harness(null);
    expect(await syncMetricsAlarmWith(h.deps, USER)).toBe('missing');
    expect(h.wakeup.set).not.toHaveBeenCalled();
    expect(h.wakeup.cancel).not.toHaveBeenCalled();
  });

  it('logs once and leaves the alarm unconfirmed when the Worker fails, without throwing', async () => {
    const h = harness({ at: new Date('2030-01-02T00:00:00Z'), version: 2 }, true);
    expect(await syncMetricsAlarmWith(h.deps, USER)).toBe('failed');
    expect(h.confirmed).toEqual([]);
    expect(h.warn).toHaveBeenCalledTimes(1);
  });
});

describe('parseMetricsAlarmPlan', () => {
  it('reads a planned time, a cancel and a missing user', () => {
    expect(parseMetricsAlarmPlan({ outcome: 'planned', at: '2030-01-02T00:00:00+00:00', version: 4 }))
      .toEqual({ at: new Date('2030-01-02T00:00:00Z'), version: 4 });
    expect(parseMetricsAlarmPlan({ outcome: 'planned', at: null, version: '7' })).toEqual({ at: null, version: 7 });
    expect(parseMetricsAlarmPlan({ outcome: 'missing' })).toBeNull();
  });

  it('throws on a plan it does not understand', () => {
    expect(() => parseMetricsAlarmPlan(null)).toThrow('no plan');
    expect(() => parseMetricsAlarmPlan({ outcome: 'other', version: 1 })).toThrow('unknown plan');
    expect(() => parseMetricsAlarmPlan({ outcome: 'planned', version: 'x' })).toThrow('unknown plan');
    expect(() => parseMetricsAlarmPlan({ outcome: 'planned', at: 'soon', version: 1 })).toThrow('invalid time');
  });
});

describe('syncMetricsAlarm', () => {
  it('makes no Worker call in interval mode', async () => {
    process.env.PUBLISH_DISPATCH = 'interval';
    expect(await syncMetricsAlarm(USER)).toBe('interval');
    expect(rpc).not.toHaveBeenCalled();
    expect(wakeupSet).not.toHaveBeenCalled();
  });

  it('plans through plan_metrics_alarm and sets the alarm in wake-up mode', async () => {
    process.env.PUBLISH_DISPATCH = 'wakeup';
    rpc.mockResolvedValue({ data: { outcome: 'planned', at: '2030-01-04T00:00:00Z', version: 9 }, error: null });
    updateEqVersion.mockResolvedValue({ error: null });
    expect(await syncMetricsAlarm(USER, { fired: true })).toBe('scheduled');
    expect(rpc).toHaveBeenCalledWith('plan_metrics_alarm', expect.objectContaining({ p_user_id: USER, p_fired: true }));
    expect(wakeupSet).toHaveBeenCalledWith(`metrics:${USER}`, new Date('2030-01-04T00:00:00Z'), 9);
    expect(updateEqVersion).toHaveBeenCalledWith('metrics_alarm_version', 9);
  });

  it('logs and answers failed when the plan read fails', async () => {
    process.env.PUBLISH_DISPATCH = 'wakeup';
    rpc.mockResolvedValue({ data: null, error: { message: 'db down' } });
    expect(await syncMetricsAlarm(USER)).toBe('failed');
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
