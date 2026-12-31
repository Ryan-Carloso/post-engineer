import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACTIVITY_HOOK_BUDGET_MS,
  runActivityHookWith,
  type ActivityHookDeps,
  type ActivityHookStore,
} from '@/lib/dispatch/activity-hook';

const USER = '00000000-0000-4000-8000-0000000000a1';
const NOW = new Date('2030-01-01T10:00:00.000Z');

function harness(overrides: Partial<ActivityHookStore> = {}, deps: Partial<ActivityHookDeps> = {}) {
  const store: ActivityHookStore = {
    claim: vi.fn(async () => true),
    nativeSeedSlots: vi.fn(async () => []),
    rearmSlots: vi.fn(async () => ['slot-1', 'slot-2']),
    tokenAccounts: vi.fn(async () => [{ id: 'acct-1', expiresAt: '2030-02-01T00:00:00.000Z', provider: 'instagram' }]),
    metricsAlarmStale: vi.fn(async () => true),
    ...overrides,
  };
  const warn = vi.fn();
  const full: ActivityHookDeps = {
    store,
    seedNative: vi.fn(async (ids: readonly string[]) => ids.map(() => 'seeded')),
    syncSlots: vi.fn(async (ids: readonly string[]) => ids.map(() => 'scheduled')),
    syncToken: vi.fn(async () => 'scheduled'),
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
  it('alerts and re-arms when ready or publishing slots have no alarm', async () => {
    const track = vi.fn();
    const h = harness({}, { track });
    const report = await runActivityHookWith(h.deps, USER);
    expect(track).toHaveBeenCalledWith('dispatch_alarm_missing', { user_id: USER, slot_count: 2 });
    expect(report.slots).toBe(2);
    expect(h.deps.syncSlots).toHaveBeenCalledWith(['slot-1', 'slot-2']);
  });

  it('does nothing beyond the claim when another run holds the hour', async () => {
    const h = harness({ claim: vi.fn(async () => false) });
    const report = await runActivityHookWith(h.deps, USER);
    expect(report).toMatchObject({ claimed: false, slots: 0, tokens: 0, metrics: false });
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

  it('seeds the native upload step of ready slots before it re-arms them', async () => {
    const h = harness({
      nativeSeedSlots: vi.fn(async () => ['slot-1', 'slot-2']),
      rearmSlots: vi.fn(async () => ['slot-1']),
    });
    const report = await runActivityHookWith(h.deps, USER);

    expect(h.store.nativeSeedSlots).toHaveBeenCalledWith(USER, NOW);
    expect(h.deps.seedNative).toHaveBeenCalledWith(['slot-1', 'slot-2']);
    expect(vi.mocked(h.store.nativeSeedSlots).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(h.store.rearmSlots).mock.invocationCallOrder[0] ?? 0,
    );
    expect(report.native).toBe(2);
    expect(report.slots).toBe(1);
  });

  it('counts only the slots where the upload step was written', async () => {
    const h = harness(
      { nativeSeedSlots: vi.fn(async () => ['slot-1', 'slot-2', 'slot-3']) },
      { seedNative: vi.fn(async () => ['seeded', 'unchanged', 'failed']) },
    );

    expect((await runActivityHookWith(h.deps, USER)).native).toBe(1);
  });

  it('calls no native seed when the user has no ready slot', async () => {
    const h = harness({ nativeSeedSlots: vi.fn(async () => []) });

    expect((await runActivityHookWith(h.deps, USER)).native).toBe(0);
    expect(h.deps.seedNative).not.toHaveBeenCalled();
  });

  it('sets every refreshable token alarm again from its stored expiry and skips other providers', async () => {
    const h = harness({
      tokenAccounts: vi.fn(async () => [
        { id: 'acct-1', expiresAt: '2030-02-01T00:00:00.000Z', provider: 'instagram' },
        { id: 'acct-2', expiresAt: '2030-01-05T00:00:00.000Z', provider: 'tumblr' },
        { id: 'acct-3', expiresAt: '2030-01-05T00:00:00.000Z', provider: 'blogger' },
        { id: 'acct-4', expiresAt: '2030-01-06T00:00:00.000Z', provider: 'linkedin' },
        { id: 'acct-5', expiresAt: '2030-01-06T00:00:00.000Z', provider: 'ghost' },
      ]),
    });
    const report = await runActivityHookWith(h.deps, USER);
    expect(h.store.tokenAccounts).toHaveBeenCalledWith(USER, NOW);
    expect(h.deps.syncToken).toHaveBeenCalledWith('acct-1', '2030-02-01T00:00:00.000Z', 'instagram');
    expect(h.deps.syncToken).toHaveBeenCalledWith('acct-2', '2030-01-05T00:00:00.000Z', 'tumblr');
    expect(h.deps.syncToken).toHaveBeenCalledWith('acct-3', '2030-01-05T00:00:00.000Z', 'blogger');
    expect(h.deps.syncToken).toHaveBeenCalledWith('acct-4', '2030-01-06T00:00:00.000Z', 'linkedin');
    expect(h.deps.syncToken).not.toHaveBeenCalledWith('acct-5', expect.anything(), expect.anything());
    expect(report.tokens).toBe(4);
  });

  it('skips a token account whose provider has no refresh window', async () => {
    const h = harness({
      tokenAccounts: vi.fn(async () => [
        { id: 'acct-1', expiresAt: '2030-02-01T00:00:00.000Z', provider: 'myspace' },
      ]),
    });
    const report = await runActivityHookWith(h.deps, USER);
    expect(h.deps.syncToken).not.toHaveBeenCalled();
    expect(report.tokens).toBe(0);
  });

  it('plans the metrics alarm again only when it is unconfirmed or overdue', async () => {
    const stale = harness();
    expect((await runActivityHookWith(stale.deps, USER)).metrics).toBe(true);
    expect(stale.deps.syncMetrics).toHaveBeenCalledWith(USER);

    const fresh = harness({ metricsAlarmStale: vi.fn(async () => false) });
    expect((await runActivityHookWith(fresh.deps, USER)).metrics).toBe(false);
    expect(fresh.deps.syncMetrics).not.toHaveBeenCalled();
  });

  it('logs a failed claim once and never throws', async () => {
    const h = harness({ claim: vi.fn(async () => { throw new Error('db down'); }) });
    await expect(runActivityHookWith(h.deps, USER)).resolves.toMatchObject({ claimed: false });
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.warn.mock.calls[0]?.[1]).toMatchObject({ user_id: USER, error: 'db down' });
  });

  it('logs a failed repair once, keeps what was done, still runs the other repairs and never throws', async () => {
    const h = harness({ tokenAccounts: vi.fn(async () => { throw new Error('read failed'); }) });
    const report = await runActivityHookWith(h.deps, USER);
    expect(report).toMatchObject({ claimed: true, slots: 2, tokens: 0, metrics: true, budgetSpent: false });
    expect(h.deps.syncMetrics).toHaveBeenCalledWith(USER);
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.warn.mock.calls[0]?.[1]).toMatchObject({ user_id: USER, error: 'tokens: read failed' });
  });

  it('logs every failed repair in one line', async () => {
    const h = harness({
      rearmSlots: vi.fn(async () => { throw new Error('rpc down'); }),
      metricsAlarmStale: vi.fn(async () => { throw new Error('profile down'); }),
    });
    const report = await runActivityHookWith(h.deps, USER);
    expect(report).toMatchObject({ slots: 0, tokens: 1, metrics: false });
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.warn.mock.calls[0]?.[1]).toMatchObject({ error: 'slots: rpc down; metrics: profile down' });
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
