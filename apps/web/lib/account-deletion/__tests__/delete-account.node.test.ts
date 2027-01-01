import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeBackend, TABLES } from './fake-backend';
import { accountTables, idOf, seedAccount } from './seed-account';

const h = vi.hoisted(() => ({
  client: { current: {} as unknown },
  removeNative: vi.fn(),
  readNative: vi.fn(),
  liveToken: vi.fn(),
  revokeWhop: vi.fn(),
}));

vi.mock('@/lib/supabase/service', () => ({ createSupabaseServiceClient: () => h.client.current }));
vi.mock('@/lib/native/adapter', () => ({ getNativeAdapter: () => ({ remove: h.removeNative, read: h.readNative }) }));
vi.mock('@/lib/live-tokens', () => ({ liveAccessToken: h.liveToken }));
vi.mock('@/lib/dispatch/dispatch', () => ({ syncSlotsDispatch: vi.fn(async () => []), syncSlotDispatch: vi.fn() }));
vi.mock('@/lib/dispatch/media-expiry', () => ({ syncMediaExpiry: vi.fn(async () => 'scheduled') }));
vi.mock('@/lib/dispatch/token-alarm', async (original) => ({
  ...(await original<typeof import('@/lib/dispatch/token-alarm')>()),
  cancelTokenAlarm: vi.fn(async () => 'none'),
}));
vi.mock('@/lib/whop/whop-client', async (original) => ({
  ...(await original<typeof import('@/lib/whop/whop-client')>()),
  revokeWhopToken: h.revokeWhop,
}));
vi.mock('@/lib/whop/whop-tokens', async (original) => ({
  ...(await original<typeof import('@/lib/whop/whop-tokens')>()),
  decryptWhopTokens: () => ({ refreshToken: 'refresh-me' }),
}));
vi.mock('@/lib/logger', () => ({
  logger: { info: vi.fn(() => 'id'), warn: vi.fn(() => 'id'), error: vi.fn(() => 'id') },
}));

import { assertAccessActive } from '@/lib/access';
import { deleteAccount } from '@/lib/account-deletion/delete-account';
import { syncSlotsDispatch } from '@/lib/dispatch/dispatch';
import { syncMediaExpiry } from '@/lib/dispatch/media-expiry';
import { cancelTokenAlarm } from '@/lib/dispatch/token-alarm';
import { logger } from '@/lib/logger';

const ANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BIA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab';
const NOW = new Date('2026-12-26T12:00:00.000Z');
const ACCESS_UNTIL = '2099-01-01T00:00:00.000Z';
const GLOBAL_TABLES = [
  'engine_heartbeat',
  'mcp_oauth_clients',
  'rate_limit_counters',
  'scheduler_leases',
  'test_deploy_supabase',
  'whop_webhook_events',
];

let backend: FakeBackend;

const wipe = (leaveScheduledOnNetworks = false) => deleteAccount(ANA, { leaveScheduledOnNetworks });
const minutes = (count: number): string => new Date(NOW.getTime() + count * 60_000).toISOString();
const post = () => backend.rows.scheduled_posts.find((row) => row.user_id === ANA);
const profile = () => backend.rows.user_profiles.find((row) => row.id === ANA);
const writes = (): string[] => backend.calls.filter((call) => /^(delete|update|r2 delete|remove|deleteUser)/.test(call));

function rowsLeft(userId: string): string[] {
  return TABLES.filter((table) => backend.rows[table].some((row) => String(row.id).endsWith(userId)));
}

function filesOf(userId: string): string[] {
  return [...backend.r2, ...Object.values(backend.legacy).flatMap((bucket) => [...bucket])].filter((key) =>
    key.includes(userId),
  );
}

function nativePost(accountIds: string[], native: Record<string, unknown> = {}): void {
  const row = post();
  if (row === undefined) throw new Error('seed a post first');
  row.publish_outcomes = accountIds.map((accountId) => ({
    provider: 'youtube',
    accountId,
    video: '',
    status: 'scheduled',
    attempts: 1,
    native: { network: 'youtube', remoteId: `remote-${accountId}`, publishAt: minutes(600), syncedVersion: 1, status: 'scheduled', ...native },
  }));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.stubEnv('R2_ENDPOINT', 'https://r2.test');
  vi.stubEnv('R2_ACCESS_KEY_ID', 'AKIDEXAMPLE');
  vi.stubEnv('R2_SECRET_ACCESS_KEY', 'secret-example');
  vi.clearAllMocks();
  h.removeNative.mockResolvedValue({ ok: true, value: null });
  h.readNative.mockResolvedValue({ ok: true, value: { status: 'scheduled', url: null } });
  h.revokeWhop.mockResolvedValue(undefined);
  h.liveToken.mockRejectedValue(new Error('token expired'));
  vi.mocked(syncMediaExpiry).mockResolvedValue('scheduled');
  backend = new FakeBackend();
  h.client.current = backend.client;
  vi.stubGlobal('fetch', backend.fetch);
  seedAccount(backend, ANA);
  seedAccount(backend, BIA);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('schema', () => {
  it('classifies every table as part of an account or shared by everybody', () => {
    expect([...accountTables(), ...GLOBAL_TABLES].sort()).toEqual([...TABLES].sort());
  });
});

describe('deleteAccount', () => {
  it('removes every row and file of the account, the auth user last', async () => {
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
    expect(rowsLeft(ANA)).toEqual([]);
    expect(filesOf(ANA)).toEqual([]);
    expect(backend.authUsers.has(ANA)).toBe(false);
    const authAt = backend.calls.indexOf('deleteUser');
    expect(backend.calls.lastIndexOf('r2 delete')).toBeLessThan(authAt);
    expect(backend.calls.indexOf('delete user_profiles')).toBeLessThan(authAt);
    expect(syncSlotsDispatch).toHaveBeenCalledWith([idOf('scheduled_posts', ANA)]);
    expect(cancelTokenAlarm).toHaveBeenCalledWith(idOf('social_accounts', ANA));
    expect(h.revokeWhop).toHaveBeenCalledExactlyOnceWith('refresh-me');
  });

  it('keeps the access of this account revoked while it deletes', async () => {
    const seen: unknown[] = [];
    backend.beforeCall = (call) => {
      if (call === 'delete user_api_keys' || call === 'delete user_profiles') seen.push(profile()?.access_until);
    };
    await wipe();
    expect(seen.slice(0, 2)).toEqual([NOW.toISOString(), NOW.toISOString()]);
    expect(backend.rows.user_profiles.find((row) => row.id === BIA)?.access_until).toBe(ACCESS_UNTIL);
  });

  it('keeps another user, a neighbouring prefix, official prompts and publish media', async () => {
    const shared = [`${ANA}0/video.mp4`, `personas/${ANA}-copy/a.png`, `publish-media/instagram/${ANA}.mp4`, `x/${ANA}/a.mp4`];
    shared.forEach((key) => backend.r2.add(key));
    backend.legacy.videos.add(`${ANA}0/video.mp4`);
    backend.rows.prompt_versions.push({ id: 'official', owner_id: null });
    const biaRows = rowsLeft(BIA);
    const biaFiles = filesOf(BIA);
    await wipe();
    expect(rowsLeft(BIA)).toEqual(biaRows);
    expect(rowsLeft(BIA)).toHaveLength(accountTables().length);
    expect(filesOf(BIA)).toEqual(biaFiles);
    expect(shared.every((key) => backend.r2.has(key))).toBe(true);
    expect(backend.legacy.videos.has(`${ANA}0/video.mp4`)).toBe(true);
    expect(backend.rows.prompt_versions.map((row) => row.id)).toEqual(['official', idOf('prompt_versions', BIA)].sort().reverse());
    expect(backend.authUsers).toEqual(new Set([BIA]));
  });

  it('refuses an id that is not a UUID before any delete', async () => {
    await expect(deleteAccount('', { leaveScheduledOnNetworks: false })).rejects.toThrow('user id');
    expect(writes()).toEqual([]);
  });

  it('changes nothing when the file storage cannot be read', async () => {
    backend.failures.set('r2 list', { message: 'down' });
    await expect(wipe()).rejects.toThrow('R2 list failed: HTTP 500');
    expect(writes()).toEqual([]);
    expect(backend.calls).not.toContain('rpc pause_access');
  });

  it('deletes more files than one listing page holds', async () => {
    for (let index = 0; index < 2_300; index += 1) backend.r2.add(`${ANA}/videos/${index}.mp4`);
    for (let index = 0; index < 1_200; index += 1) backend.legacy.uploads.add(`scheduled-media/${ANA}/${index}.png`);
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
    expect(filesOf(ANA)).toEqual([]);
  });

  it('deletes more posts than one page holds', async () => {
    for (let index = 0; index < 250; index += 1) {
      backend.rows.scheduled_posts.push({ id: `${index}:${ANA}`, user_id: ANA, status: 'published' });
    }
    await wipe();
    expect(rowsLeft(ANA)).toEqual([]);
    expect(vi.mocked(syncSlotsDispatch).mock.calls.flatMap(([ids]) => ids)).toHaveLength(251);
  });

  it('keeps a fresh upload row so a late upload still expires', async () => {
    backend.rows.video_uploads.push({ id: `late:${ANA}`, user_id: ANA, status: 'consumed', consumed_at: minutes(-1), created_at: minutes(-19) });
    backend.rows.video_uploads.push({ id: `old:${ANA}`, user_id: ANA, status: 'ready', created_at: minutes(-20) });
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
    const left = backend.rows.video_uploads.filter((row) => row.user_id === ANA);
    expect(left).toEqual([
      expect.objectContaining({ id: `late:${ANA}`, status: 'pending', consumed_at: null, expires_at: minutes(75) }),
    ]);
    expect(syncMediaExpiry).toHaveBeenCalledWith('video_upload', `late:${ANA}`, minutes(75));
  });

  it('stops before the auth user when the late upload has no expiry alarm', async () => {
    backend.rows.video_uploads.push({ id: `late:${ANA}`, user_id: ANA, status: 'ready', created_at: minutes(-1) });
    vi.mocked(syncMediaExpiry).mockResolvedValue('failed');
    await expect(wipe()).rejects.toThrow('expiry alarm');
    expect(backend.calls).not.toContain('deleteUser');
  });
});

describe('a post in flight', () => {
  it.each([[1], [30]])('refuses while a publishing lease ends in %i minutes', async (lease) => {
    Object.assign(post() ?? {}, { status: 'publishing', publish_not_before: minutes(lease) });
    await expect(wipe()).resolves.toEqual({ status: 'publishing' });
    expect(backend.calls).not.toContain('rpc pause_access');
    expect(writes()).toEqual([]);
  });

  it.each([[-1], [31]])('deletes a parked post whose next attempt is %i minutes away', async (next) => {
    Object.assign(post() ?? {}, { status: 'publishing', publish_not_before: minutes(next) });
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
  });

  it('restores access when a post starts between the check and the revoke', async () => {
    backend.beforeCall = (call) => {
      if (call === 'rpc pause_access') Object.assign(post() ?? {}, { status: 'publishing', publish_not_before: minutes(5) });
    };
    await expect(wipe()).resolves.toEqual({ status: 'publishing' });
    expect(profile()).toMatchObject({ access_until: ACCESS_UNTIL, access_paused_at: null, access_before_pause: null });
    expect(writes()).toEqual([]);
  });

  it('never deletes a post claimed after the checks', async () => {
    backend.beforeCall = (call) => {
      if (call === 'delete user_api_keys') Object.assign(post() ?? {}, { status: 'publishing', publish_not_before: minutes(5) });
    };
    await expect(wipe()).rejects.toThrow('still publishing');
    expect(post()).toBeDefined();
    expect(filesOf(ANA)).toHaveLength(6);
    expect(backend.calls).not.toContain('deleteUser');
  });
});

describe('posts scheduled on a network', () => {
  it('cancels them there before deleting anything', async () => {
    nativePost(['a', 'b']);
    h.removeNative.mockImplementation(async () => {
      expect(rowsLeft(ANA)).toHaveLength(accountTables().length);
      return { ok: true, value: null };
    });
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
    expect(h.removeNative).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['scheduled', -1],
    ['scheduled', 0],
    ['unknown', -30],
    ['out_of_sync', -5],
  ])('leaves a %s item on the network when its publish time was %i minutes away', async (status, at) => {
    nativePost(['a'], { status, publishAt: minutes(at) });
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
    expect(h.removeNative).not.toHaveBeenCalled();
  });

  it('leaves an item the network already published ahead of its time', async () => {
    nativePost(['a']);
    h.readNative.mockResolvedValue({ ok: true, value: { status: 'published', url: null } });
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
    expect(h.removeNative).not.toHaveBeenCalled();
  });

  it.each([
    ['its publish time is missing', { publishAt: undefined }, null],
    ['its publish time is unreadable', { publishAt: 'soon' }, null],
    ['it publishes in less than two minutes', { publishAt: minutes(1) }, null],
    ['the network cannot be read', {}, { ok: false, code: 'transient', message: 'down' }],
    ['the network has no clear state for it', {}, { ok: true, value: { status: 'pending', url: null } }],
  ])('names the network instead of removing when %s', async (_name, native, reading) => {
    nativePost(['a'], native);
    if (reading !== null) h.readNative.mockResolvedValue(reading);
    const refusal = { status: 'scheduled_on_networks', networks: ['YouTube'] };
    await expect(wipe()).resolves.toEqual(refusal);
    await expect(wipe()).resolves.toEqual(refusal);
    expect(h.removeNative).not.toHaveBeenCalled();
    await expect(wipe(true)).resolves.toEqual({ status: 'deleted' });
  });

  it('cancels a post that was scheduled there between the first pass and the revoke', async () => {
    backend.beforeCall = (call) => {
      if (call === 'rpc pause_access') nativePost(['late']);
    };
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
    expect(h.removeNative).toHaveBeenCalledTimes(1);
  });

  it('asks a network that refused only once when the user accepts it', async () => {
    nativePost(['a']);
    h.removeNative.mockResolvedValue({ ok: false, code: 'unauthorized', message: 'expired' });
    await wipe(true);
    expect(h.removeNative).toHaveBeenCalledTimes(1);
  });

  it('never revokes access and deletes nothing when the network refuses', async () => {
    nativePost(['a', 'b']);
    h.removeNative.mockResolvedValue({ ok: false, code: 'unauthorized', message: 'expired' });
    await expect(wipe()).resolves.toEqual({ status: 'scheduled_on_networks', networks: ['YouTube'] });
    expect(profile()?.access_until).toBe(ACCESS_UNTIL);
    expect(rowsLeft(ANA)).toHaveLength(accountTables().length);
    expect(filesOf(ANA)).toHaveLength(6);
    expect(backend.calls).not.toContain('rpc pause_access');
    expect(writes().filter((call) => !call.startsWith('update'))).toEqual([]);
  });

  it('continues after a refusal once the user accepts it', async () => {
    nativePost(['a']);
    h.removeNative.mockResolvedValue({ ok: false, code: 'unauthorized', message: 'expired' });
    await expect(wipe(true)).resolves.toEqual({ status: 'deleted' });
    expect(rowsLeft(ANA)).toEqual([]);
  });

  it('names the network of a live that could not be ended', async () => {
    Object.assign(backend.rows.live_sessions[0], { status: 'live' });
    Object.assign(backend.rows.live_destinations[0], { provider: 'youtube', status: 'ready', external_id: 'live-1' });
    await expect(wipe()).resolves.toEqual({ status: 'scheduled_on_networks', networks: ['YouTube'] });
    expect(profile()?.access_until).toBe(ACCESS_UNTIL);
  });

  it('ends an open live that needs no network call', async () => {
    Object.assign(backend.rows.live_sessions[0], { status: 'created' });
    Object.assign(backend.rows.live_destinations[0], { provider: 'kick', status: 'ready' });
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
  });

});

describe('restoring access', () => {
  const restores = () => backend.calls.filter((call) => call === 'rpc resume_access');

  beforeEach(() => {
    backend.beforeCall = (call) => {
      if (call === 'rpc pause_access') Object.assign(post() ?? {}, { status: 'publishing', publish_not_before: minutes(5) });
      if (call === 'rpc resume_access' && restores().length === 2) backend.failures.delete(call);
    };
  });

  it('keeps access that was changed while the deletion had it paused', async () => {
    const start = backend.beforeCall;
    const operatorRevoked = minutes(-60);
    let paused = false;
    backend.beforeCall = (call) => {
      start(call);
      if (call === 'select scheduled_posts' && paused) Object.assign(profile() ?? {}, { access_until: operatorRevoked });
      if (call === 'rpc pause_access') paused = true;
    };
    await expect(wipe()).resolves.toEqual({ status: 'publishing' });
    expect(profile()?.access_until).toBe(operatorRevoked);
  });

  it('gives back the first access when an earlier deletion stopped half way', async () => {
    Object.assign(profile() ?? {}, { access_until: minutes(-20), access_paused_at: minutes(-20), access_before_pause: ACCESS_UNTIL });
    await expect(wipe()).resolves.toEqual({ status: 'publishing' });
    expect(profile()?.access_until).toBe(ACCESS_UNTIL);
  });

  it('leaves the account paused by a newer deletion alone', async () => {
    const start = backend.beforeCall;
    let paused = false;
    backend.beforeCall = (call) => {
      start(call);
      if (call === 'select scheduled_posts' && paused) Object.assign(profile() ?? {}, { access_until: minutes(1), access_paused_at: minutes(1) });
      if (call === 'rpc pause_access') paused = true;
    };
    await expect(wipe()).resolves.toEqual({ status: 'publishing' });
    expect(profile()).toMatchObject({ access_until: minutes(1), access_before_pause: ACCESS_UNTIL });
  });

  it('leaves a pause it never took alone when pausing fails', async () => {
    const pausedAt = minutes(-20);
    Object.assign(profile() ?? {}, { access_until: pausedAt, access_paused_at: pausedAt, access_before_pause: ACCESS_UNTIL });
    backend.failures.set('rpc pause_access', { message: 'down' });
    await expect(wipe()).rejects.toThrow('pause_access failed: down');
    expect(restores()).toHaveLength(0);
    expect(profile()).toMatchObject({ access_until: pausedAt, access_paused_at: pausedAt, access_before_pause: ACCESS_UNTIL });
  });

  it('tries again after a failed write', async () => {
    backend.failures.set('rpc resume_access', { message: 'down' });
    await expect(wipe()).resolves.toEqual({ status: 'publishing' });
    expect(restores()).toHaveLength(3);
    expect(profile()?.access_until).toBe(ACCESS_UNTIL);
  });

  it('fails instead of answering "publishing" when access stays revoked', async () => {
    const start = backend.beforeCall;
    backend.beforeCall = (call) => {
      if (call !== 'rpc resume_access') start(call);
    };
    backend.failures.set('rpc resume_access', { message: 'down' });
    await expect(wipe()).rejects.toThrow('access restore failed: down');
    expect(restores()).toHaveLength(3);
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('could not be restored'),
      expect.anything(),
      { user_id: ANA },
    );
  });
});

describe('a token that outlives the account', () => {
  it('cannot bring the profile and its beta seat back', async () => {
    await wipe();
    const response = await assertAccessActive(ANA, { route: 'POST /x' });
    expect(response?.status).toBe(401);
    expect(profile()).toBeUndefined();
  });
});

describe('failures and reruns', () => {
  const steps = [
    'rpc pause_access',
    'delete user_api_keys',
    'delete mcp_oauth_refresh_tokens',
    'select whop_connections',
    'delete scheduled_posts',
    'select social_accounts',
    'r2 delete',
    'list bucket personas',
    'remove bucket videos',
    'update video_uploads',
    'delete video_uploads',
    ...['schedules', 'social_accounts', 'personas', 'prompt_versions', 'whop_ledger', 'user_profiles'].map((table) => `delete ${table}`),
  ];

  it.each(steps)('never reaches the auth user when "%s" fails, and a rerun finishes', async (step) => {
    backend.failures.set(step, { message: 'boom' });
    await expect(wipe()).rejects.toThrow();
    expect(backend.calls).not.toContain('deleteUser');
    expect(backend.authUsers.has(ANA)).toBe(true);
    backend.failures.clear();
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
    expect([...rowsLeft(ANA), ...filesOf(ANA)]).toEqual([]);
    expect(rowsLeft(BIA)).toHaveLength(accountTables().length);
  });

  it('fails when the auth user cannot be deleted, and a rerun finishes', async () => {
    backend.failures.set('deleteUser', { message: 'boom', status: 500 });
    await expect(wipe()).rejects.toThrow('auth user delete failed');
    backend.failures.clear();
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
  });

  it('treats a second submit as done', async () => {
    await expect(Promise.all([wipe(), wipe()])).resolves.toEqual([{ status: 'deleted' }, { status: 'deleted' }]);
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
    expect(rowsLeft(BIA)).toHaveLength(accountTables().length);
  });

  it('fails when a file arrives after the files were deleted', async () => {
    backend.beforeCall = (call) => {
      if (call === 'delete user_profiles') backend.r2.add(`${ANA}/late.mp4`);
    };
    await expect(wipe()).rejects.toThrow('still stored');
    expect(backend.calls).not.toContain('deleteUser');
  });

  it('sweeps a profile another tab wrote during the deletion', async () => {
    backend.beforeCall = (call) => {
      if (call === 'deleteUser') backend.rows.user_profiles.push({ id: ANA, access_until: ACCESS_UNTIL });
    };
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
    expect(profile()).toBeUndefined();
  });

  it('reports rows it could not sweep without failing a finished deletion', async () => {
    backend.beforeCall = (call) => {
      if (call === 'deleteUser') backend.failures.set('delete personas', { message: 'down' });
    };
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('could not be swept'), expect.any(Error), { user_id: ANA });
  });

  it('pauses when time runs out while deleting, and the next call finishes', async () => {
    backend.beforeCall = (call) => {
      if (call === 'delete user_api_keys') vi.setSystemTime(NOW.getTime() + 240_000);
    };
    await expect(wipe()).resolves.toEqual({ status: 'in_progress' });
    expect(post()).toBeDefined();
    backend.beforeCall = () => undefined;
    await expect(wipe()).resolves.toEqual({ status: 'deleted' });
  });

  it('restores access when time runs out before anything was deleted', async () => {
    backend.beforeCall = (call) => {
      if (call !== 'rpc pause_access') return;
      nativePost(['a']);
      vi.setSystemTime(NOW.getTime() + 240_000);
    };
    await expect(wipe()).resolves.toEqual({ status: 'in_progress' });
    expect(profile()?.access_until).toBe(ACCESS_UNTIL);
    expect(h.removeNative).not.toHaveBeenCalled();
  });
});
