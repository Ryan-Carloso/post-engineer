import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACTIVITY_HOOK_BUDGET_MS,
  runActivityHookWith,
  type ActivityHookDeps,
  type ActivityHookStore,
  type OverdueMedia,
} from '@/lib/dispatch/activity-hook';

const USER = '00000000-0000-4000-8000-0000000000a1';
const NOW = new Date('2030-01-01T10:00:00.000Z');

function harness(overrides: Partial<ActivityHookStore> = {}, deps: Partial<ActivityHookDeps> = {}) {
  const store: ActivityHookStore = {
    claim: vi.fn(async () => true),
    rearmSlots: vi.fn(async () => ['slot-1', 'slot-2']),
    tokenAccounts: vi.fn(async () => [{ id: 'acct-1', expiresAt: '2030-02-01T00:00:00.000Z' }]),
    metricsAlarmStale: vi.fn(async () => true),
    overdueMedia: vi.fn(async (): Promise<OverdueMedia[]> => [{ kind: 'video_upload', id: 'upload-1' }]),
    ...overrides,
  };
  const warn = vi.fn();
  const full: ActivityHookDeps = {
    store,
    syncSlots: vi.fn(async (ids: readonly string[]) => ids.map(() => 'scheduled')),
    syncToken: vi.fn(async () => 'scheduled'),
    syncMedia: vi.fn(async () => 'scheduled'),
    syncMetrics: vi.fn(async () => 'scheduled'),
    clock: () => NOW,
    logger: { warn },
    ...deps,
  };
  return { deps: full, store, warn };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('runActivityHookWith', () => {
  it('does nothing beyond the claim when another run holds the hour', async () => {
    const h = harness({ claim: vi.fn(async () => false) });
    const report = await runActivityHookWith(h.deps, USER);
    expect(report).toMatchObject({ claimed: false, slots: 0, tokens: 0, media: 0, metrics: false });
    expect(h.store.claim).toHaveBeenCalledWith(USER, NOW);
    expect(h.store.rearmSlots).not.toHaveBeenCalled();
    expect(h.deps.syncToken).not.toHaveBeenCalled();
    expect(h.deps.syncMetrics).not.toHaveBeenCalled();
    expect(h.warn).not.toHaveBeenCalled();
  });

  it('sets the alarm again for the slots the database picked and bumped', async () => {
    const h = harness();
    const report = await runActivityHookWith(h.deps, USER);
    expect(h.store.rearmSlots).toHaveBeenCalledWith(USER, NOW);
    expect(h.deps.syncSlots).toHaveBeenCalledWith(['slot-1', 'slot-2']);
    expect(report.slots).toBe(2);
  });

  it('calls no slot sync when no slot needs a new alarm', async () => {
    const h = harness({ rearmSlots: vi.fn(async () => []) });
    expect((await runActivityHookWith(h.deps, USER)).slots).toBe(0);
    expect(h.deps.syncSlots).not.toHaveBeenCalled();
  });

  it('counts only the slots whose alarm was set or cancelled', async () => {
    const h = harness({}, { syncSlots: vi.fn(async () => ['scheduled', 'failed', 'cancelled']) });
    expect((await runActivityHookWith(h.deps, USER)).slots).toBe(2);
  });

  it('sets every Instagram and Threads token alarm again from its stored expiry', async () => {
    const h = harness({
      tokenAccounts: vi.fn(async () => [
        { id: 'acct-1', expiresAt: '2030-02-01T00:00:00.000Z' },
        { id: 'acct-2', expiresAt: '2030-01-05T00:00:00.000Z' },
      ]),
    });
    const report = await runActivityHookWith(h.deps, USER);
    expect(h.store.tokenAccounts).toHaveBeenCalledWith(USER, NOW);
    expect(h.deps.syncToken).toHaveBeenCalledWith('acct-1', '2030-02-01T00:00:00.000Z');
    expect(h.deps.syncToken).toHaveBeenCalledWith('acct-2', '2030-01-05T00:00:00.000Z');
    expect(report.tokens).toBe(2);
  });

  it('plans the metrics alarm again only when it is unconfirmed or overdue', async () => {
    const stale = harness();
    expect((await runActivityHookWith(stale.deps, USER)).metrics).toBe(true);
    expect(stale.deps.syncMetrics).toHaveBeenCalledWith(USER);

    const fresh = harness({ metricsAlarmStale: vi.fn(async () => false) });
    expect((await runActivityHookWith(fresh.deps, USER)).metrics).toBe(false);
    expect(fresh.deps.syncMetrics).not.toHaveBeenCalled();
  });

  it('sets overdue media alarms at now, so the Worker accepts a version above the retired one', async () => {
    const h = harness({
      overdueMedia: vi.fn(async (): Promise<OverdueMedia[]> => [
        { kind: 'video_upload', id: 'upload-1' },
        { kind: 'slot_image', id: 'slot-9' },
      ]),
    });
    const report = await runActivityHookWith(h.deps, USER);
    expect(h.deps.syncMedia).toHaveBeenCalledWith({ kind: 'video_upload', id: 'upload-1' }, NOW);
    expect(h.deps.syncMedia).toHaveBeenCalledWith({ kind: 'slot_image', id: 'slot-9' }, NOW);
    expect(report.media).toBe(2);
  });

  it('logs a failed claim once and never throws', async () => {
    const h = harness({ claim: vi.fn(async () => { throw new Error('db down'); }) });
    await expect(runActivityHookWith(h.deps, USER)).resolves.toMatchObject({ claimed: false });
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.warn.mock.calls[0]?.[1]).toMatchObject({ userId: USER, error: 'db down' });
  });

  it('logs a failed repair once, keeps what was done and never throws', async () => {
    const h = harness({ tokenAccounts: vi.fn(async () => { throw new Error('read failed'); }) });
    const report = await runActivityHookWith(h.deps, USER);
    expect(report).toMatchObject({ claimed: true, slots: 2, tokens: 0, budgetSpent: false });
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.deps.syncMetrics).not.toHaveBeenCalled();
  });

  it('stops starting new repairs once the budget has passed', async () => {
    let tick = NOW.getTime();
    const h = harness(
      {
        rearmSlots: vi.fn(async () => {
          tick += ACTIVITY_HOOK_BUDGET_MS;
          return ['slot-1'];
        }),
      },
      { clock: () => new Date(tick) },
    );
    const report = await runActivityHookWith(h.deps, USER);
    expect(report).toMatchObject({ slots: 1, budgetSpent: true });
    expect(h.store.tokenAccounts).not.toHaveBeenCalled();
    expect(h.warn).toHaveBeenCalledTimes(1);
  });

  it('returns at the budget when a repair hangs', async () => {
    vi.useFakeTimers();
    const h = harness({ rearmSlots: vi.fn(() => new Promise<string[]>(() => undefined)) });
    const running = runActivityHookWith(h.deps, USER);
    await vi.advanceTimersByTimeAsync(ACTIVITY_HOOK_BUDGET_MS);
    const report = await running;
    expect(report).toMatchObject({ claimed: true, budgetSpent: true });
    expect(h.store.tokenAccounts).not.toHaveBeenCalled();
    expect(h.warn).toHaveBeenCalledTimes(1);
  });

  it('honours a shorter budget from its deps', async () => {
    vi.useFakeTimers();
    const h = harness({ rearmSlots: vi.fn(() => new Promise<string[]>(() => undefined)) }, { budgetMs: 10 });
    const running = runActivityHookWith(h.deps, USER);
    await vi.advanceTimersByTimeAsync(10);
    expect((await running).budgetSpent).toBe(true);
  });
});
