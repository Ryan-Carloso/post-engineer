import { describe, expect, it, vi } from 'vitest';
import { ACTIVITY_MAX_ACCOUNTS, ACTIVITY_MAX_MEDIA, ACTIVITY_MAX_SLOTS } from '@/lib/dispatch/activity-hook';
import { createActivityHookStore } from '@/lib/dispatch/activity-store';

const USER = '00000000-0000-4000-8000-0000000000a1';
const NOW = new Date('2030-01-01T10:00:00.000Z');
const GRACE_BEFORE = '2030-01-01T09:58:00.000Z';

type Result = { data: unknown; error: { message: string } | null };

function fakeSupabase(tables: Record<string, Result>, rpcs: Record<string, Result> = {}) {
  const calls: Array<{ table: string; method: string; args: unknown[] }> = [];
  const from = vi.fn((table: string) => {
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'gt', 'lte', 'order', 'limit']) {
      chain[method] = (...args: unknown[]) => {
        calls.push({ table, method, args });
        return chain;
      };
    }
    chain.maybeSingle = async () => tables[table];
    chain.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(tables[table]).then(resolve, reject);
    return chain;
  });
  const rpc = vi.fn(async (name: string) => rpcs[name]);
  const called = (table: string, method: string) =>
    calls.filter((call) => call.table === table && call.method === method).map((call) => call.args);
  return { client: { from, rpc } as never, rpc, called };
}

describe('createActivityHookStore', () => {
  it('claims the hook for one hour through claim_activity_hook', async () => {
    const fake = fakeSupabase({}, { claim_activity_hook: { data: true, error: null } });
    expect(await createActivityHookStore(fake.client).claim(USER, NOW)).toBe(true);
    expect(fake.rpc).toHaveBeenCalledWith('claim_activity_hook', {
      p_user_id: USER,
      p_now: NOW.toISOString(),
      p_min_interval: '3600 seconds',
    });
  });

  it('treats anything but true as not claimed, and raises a failed claim', async () => {
    const refused = fakeSupabase({}, { claim_activity_hook: { data: false, error: null } });
    expect(await createActivityHookStore(refused.client).claim(USER, NOW)).toBe(false);
    const broken = fakeSupabase({}, { claim_activity_hook: { data: null, error: { message: 'boom' } } });
    await expect(createActivityHookStore(broken.client).claim(USER, NOW)).rejects.toThrow('claim_activity_hook failed: boom');
  });

  it('asks rearm_user_slot_dispatch for a bounded list of slots with a grace', async () => {
    const fake = fakeSupabase({}, { rearm_user_slot_dispatch: { data: ['slot-1', { id: 'slot-2' }], error: null } });
    expect(await createActivityHookStore(fake.client).rearmSlots(USER, NOW)).toEqual(['slot-1', 'slot-2']);
    expect(fake.rpc).toHaveBeenCalledWith('rearm_user_slot_dispatch', {
      p_user_id: USER,
      p_now: NOW.toISOString(),
      p_grace: '120 seconds',
      p_limit: ACTIVITY_MAX_SLOTS,
    });
  });

  it('raises a failed or malformed slot re-arm', async () => {
    const failed = fakeSupabase({}, { rearm_user_slot_dispatch: { data: null, error: { message: 'boom' } } });
    await expect(createActivityHookStore(failed.client).rearmSlots(USER, NOW)).rejects.toThrow('boom');
    const malformed = fakeSupabase({}, { rearm_user_slot_dispatch: { data: [7], error: null } });
    await expect(createActivityHookStore(malformed.client).rearmSlots(USER, NOW)).rejects.toThrow('without id');
    const empty = fakeSupabase({}, { rearm_user_slot_dispatch: { data: null, error: null } });
    await expect(createActivityHookStore(empty.client).rearmSlots(USER, NOW)).rejects.toThrow('no list');
  });

  it('lists the user\'s unexpired Instagram and Threads tokens, bounded', async () => {
    const fake = fakeSupabase({
      social_accounts: {
        data: [
          { id: 'acct-1', token_expires_at: '2030-02-01T00:00:00.000Z' },
          { id: 'acct-2', token_expires_at: null },
        ],
        error: null,
      },
    });
    expect(await createActivityHookStore(fake.client).tokenAccounts(USER, NOW)).toEqual([
      { id: 'acct-1', expiresAt: '2030-02-01T00:00:00.000Z' },
    ]);
    expect(fake.called('social_accounts', 'eq')).toEqual([['user_id', USER]]);
    expect(fake.called('social_accounts', 'in')).toEqual([['provider', ['instagram', 'threads']]]);
    expect(fake.called('social_accounts', 'gt')).toEqual([['token_expires_at', NOW.toISOString()]]);
    expect(fake.called('social_accounts', 'limit')).toEqual([[ACTIVITY_MAX_ACCOUNTS]]);
  });

  it('raises a failed token read', async () => {
    const fake = fakeSupabase({ social_accounts: { data: null, error: { message: 'boom' } } });
    await expect(createActivityHookStore(fake.client).tokenAccounts(USER, NOW)).rejects.toThrow('boom');
    const empty = fakeSupabase({ social_accounts: { data: null, error: null } });
    await expect(createActivityHookStore(empty.client).tokenAccounts(USER, NOW)).rejects.toThrow('no list');
  });

  it.each([
    ['never confirmed', { metrics_alarm_at: null, metrics_alarm_set_at: null }, true],
    ['confirmed and pending', { metrics_alarm_at: '2030-01-02T00:00:00.000Z', metrics_alarm_set_at: '2030-01-01T00:00:00.000Z' }, false],
    ['confirmed with nothing pending', { metrics_alarm_at: null, metrics_alarm_set_at: '2030-01-01T00:00:00.000Z' }, false],
    ['confirmed but its time passed beyond the grace', { metrics_alarm_at: '2030-01-01T09:00:00.000Z', metrics_alarm_set_at: '2030-01-01T00:00:00.000Z' }, true],
    ['confirmed and firing right now', { metrics_alarm_at: '2030-01-01T09:59:00.000Z', metrics_alarm_set_at: '2030-01-01T00:00:00.000Z' }, false],
  ])('calls a metrics alarm %s stale: %s', async (_label, row, stale) => {
    const fake = fakeSupabase({ user_profiles: { data: row, error: null } });
    expect(await createActivityHookStore(fake.client).metricsAlarmStale(USER, NOW)).toBe(stale);
  });

  it('calls no metrics alarm stale for a missing profile, and raises a failed read', async () => {
    const missing = fakeSupabase({ user_profiles: { data: null, error: null } });
    expect(await createActivityHookStore(missing.client).metricsAlarmStale(USER, NOW)).toBe(false);
    const failed = fakeSupabase({ user_profiles: { data: null, error: { message: 'boom' } } });
    await expect(createActivityHookStore(failed.client).metricsAlarmStale(USER, NOW)).rejects.toThrow('boom');
  });

  it('lists overdue uploads and slot images with the sweep\'s own conditions', async () => {
    const fake = fakeSupabase({
      video_uploads: { data: [{ id: 'upload-1' }], error: null },
      scheduled_posts: { data: [{ id: 'slot-1' }], error: null },
    });
    expect(await createActivityHookStore(fake.client).overdueMedia(USER, NOW)).toEqual([
      { kind: 'video_upload', id: 'upload-1' },
      { kind: 'slot_image', id: 'slot-1' },
    ]);
    expect(fake.called('video_uploads', 'in')).toEqual([['status', ['pending', 'ready']]]);
    expect(fake.called('video_uploads', 'lte')).toEqual([['expires_at', GRACE_BEFORE]]);
    expect(fake.called('scheduled_posts', 'eq')).toEqual([['user_id', USER], ['media_kind', 'image']]);
    expect(fake.called('scheduled_posts', 'in')).toEqual([['status', ['failed', 'published']]]);
    expect(fake.called('scheduled_posts', 'lte')).toEqual([['media_expires_at', GRACE_BEFORE]]);
    expect(fake.called('scheduled_posts', 'limit')).toEqual([[ACTIVITY_MAX_MEDIA - 1]]);
  });

  it('skips slot images once uploads fill the bound', async () => {
    const uploads = Array.from({ length: ACTIVITY_MAX_MEDIA }, (_, index) => ({ id: `upload-${index}` }));
    const fake = fakeSupabase({ video_uploads: { data: uploads, error: null } });
    expect(await createActivityHookStore(fake.client).overdueMedia(USER, NOW)).toHaveLength(ACTIVITY_MAX_MEDIA);
    expect(fake.called('scheduled_posts', 'select')).toEqual([]);
  });

  it('raises a failed media read', async () => {
    const uploads = fakeSupabase({ video_uploads: { data: null, error: { message: 'uploads down' } } });
    await expect(createActivityHookStore(uploads.client).overdueMedia(USER, NOW)).rejects.toThrow('uploads down');
    const images = fakeSupabase({
      video_uploads: { data: [], error: null },
      scheduled_posts: { data: null, error: { message: 'images down' } },
    });
    await expect(createActivityHookStore(images.client).overdueMedia(USER, NOW)).rejects.toThrow('images down');
  });
});
