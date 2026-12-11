import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActivityHookDeps } from '@/lib/dispatch/activity-hook';

const mocks = vi.hoisted(() => ({
  runActivityHookWith: vi.fn(async (_deps: unknown, _userId: string) => ({ claimed: true })),
  runAfterResponse: vi.fn(async (_label: string, work: () => Promise<unknown>) => {
    await work();
  }),
  syncMetricsAlarm: vi.fn(async () => 'scheduled'),
  wakeup: { set: vi.fn(async () => undefined), cancel: vi.fn(async () => undefined) },
  defaultWakeupClient: vi.fn(),
  warn: vi.fn(),
  supabase: { from: vi.fn(), rpc: vi.fn() },
}));

vi.mock('@/lib/dispatch/activity-hook', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/dispatch/activity-hook')>()),
  runActivityHookWith: mocks.runActivityHookWith,
}));
vi.mock('@/lib/after-response', () => ({ runAfterResponse: mocks.runAfterResponse }));
vi.mock('@/lib/metrics/metrics-alarm', () => ({ syncMetricsAlarm: mocks.syncMetricsAlarm }));
vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => mocks.supabase }));
vi.mock('@/lib/logger', () => ({ logger: { warn: mocks.warn, info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/dispatch/dispatch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/dispatch/dispatch')>()),
  defaultWakeupClient: mocks.defaultWakeupClient,
}));

import { ACTIVITY_LOCAL_MEMO_MS, onUserActivity, runUserActivity } from '@/lib/dispatch/user-activity';

let userCounter = 0;
function freshUser(): string {
  userCounter += 1;
  return `00000000-0000-4000-8000-${String(userCounter).padStart(12, '0')}`;
}

function lastDeps(): ActivityHookDeps {
  const call = mocks.runActivityHookWith.mock.calls.at(-1);
  if (call === undefined) throw new Error('the hook did not run');
  return call[0] as ActivityHookDeps;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.defaultWakeupClient.mockReturnValue(mocks.wakeup);
  vi.stubEnv('PUBLISH_DISPATCH', 'wakeup');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('onUserActivity', () => {
  it('does nothing at all in interval mode, not even the claim', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'interval');
    await onUserActivity(freshUser());
    expect(mocks.runAfterResponse).not.toHaveBeenCalled();
    expect(mocks.runActivityHookWith).not.toHaveBeenCalled();
  });

  it('runs the hook after the response in wakeup mode', async () => {
    const userId = freshUser();
    await onUserActivity(userId);
    expect(mocks.runAfterResponse).toHaveBeenCalledWith('user activity hook', expect.any(Function));
    expect(mocks.runActivityHookWith).toHaveBeenCalledWith(expect.anything(), userId);
  });
});

describe('runUserActivity', () => {
  it('asks the database at most once per user and instance inside the memo window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2030-01-01T10:00:00.000Z'));
    const userId = freshUser();
    await runUserActivity(userId);
    await runUserActivity(userId);
    expect(mocks.runActivityHookWith).toHaveBeenCalledTimes(1);
    await runUserActivity(freshUser());
    expect(mocks.runActivityHookWith).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date(Date.now() + ACTIVITY_LOCAL_MEMO_MS));
    await runUserActivity(userId);
    expect(mocks.runActivityHookWith).toHaveBeenCalledTimes(3);
  });

  it('does nothing in interval mode', async () => {
    vi.stubEnv('PUBLISH_DISPATCH', 'interval');
    await runUserActivity(freshUser());
    expect(mocks.runActivityHookWith).not.toHaveBeenCalled();
  });

  it('logs once and does not throw when the Worker is not configured', async () => {
    mocks.defaultWakeupClient.mockImplementation(() => {
      throw new Error('Wake-up dispatch is not configured');
    });
    await expect(runUserActivity(freshUser())).resolves.toBeUndefined();
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(mocks.runActivityHookWith).not.toHaveBeenCalled();
  });

  it('wires slots, tokens, media and metrics to the existing alarm code', async () => {
    const userId = freshUser();
    const slotRead = { maybeSingle: vi.fn(async () => ({ data: null, error: null })) };
    const chain = { select: () => chain, eq: () => chain, ...slotRead };
    mocks.supabase.from.mockReturnValue(chain);
    await runUserActivity(userId);
    const deps = lastDeps();

    expect(await deps.syncSlots(['slot-1'])).toEqual(['cancelled']);
    expect(mocks.wakeup.cancel).toHaveBeenCalledWith('slot:slot-1', Number.MAX_SAFE_INTEGER);

    const expires = new Date(deps.clock().getTime() + 60 * 24 * 60 * 60 * 1000).toISOString();
    expect(await deps.syncToken('acct-1', expires)).toBe('scheduled');
    expect(mocks.wakeup.set).toHaveBeenCalledWith('token:acct-1', expect.any(Date), expect.any(Number));

    const at = new Date('2030-01-01T10:00:00.000Z');
    expect(await deps.syncMedia({ kind: 'video_upload', id: 'upload-1' }, at)).toBe('scheduled');
    expect(mocks.wakeup.set).toHaveBeenCalledWith('media:video_upload:upload-1', at, at.getTime());

    expect(await deps.syncMetrics(userId)).toBe('scheduled');
    expect(mocks.syncMetricsAlarm).toHaveBeenCalledWith(userId);
  });
});
