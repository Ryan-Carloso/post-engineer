import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextResponse } from 'next/server';

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));

vi.mock('@/lib/social-accounts', () => ({
  listSocialAccounts: vi.fn(),
  deleteSocialAccount: vi.fn(),
  getEncryptedTokensByIds: vi.fn(),
}));

vi.mock('@/lib/account-profile-sync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/account-profile-sync')>();
  return {
    syncAccountProfile: vi.fn(),
    credentialFailureHeld: actual.credentialFailureHeld,
    forcedSyncHeld: actual.forcedSyncHeld,
    isCredentialSyncFailure: actual.isCredentialSyncFailure,
    profileSyncPending: actual.profileSyncPending,
    recordProfileSyncFailure: vi.fn(async () => undefined),
  };
});

vi.mock('@/lib/supabase/service', () => ({
  createSupabaseServiceClient: vi.fn(),
}));

vi.mock('@/lib/api-keys', () => ({
  resolveApiKey: vi.fn(),
  validateApiKeyFormat: (key: string) => key.startsWith('post-engineer_'),
}));

vi.mock('@/lib/youtube-user-limits', () => ({
  takeYouTubeUserCall: vi.fn(async () => ({ allowed: true, remaining: 1, retryAfterSeconds: 0 })),
}));

vi.mock('@/lib/native/sync-actions', () => ({
  cancelNativeOnAccountDisconnect: vi.fn(async () => ({ refusal: null, stillScheduled: [] })),
}));

const endForAccount = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/lib/live-route', () => ({ liveService: () => ({ endForAccount }) }));

import { recordProfileSyncFailure } from '@/lib/account-profile-sync';
import { finishProfileSync, startProfileSync } from '@/lib/profile-sync-guard';
import { GET, DELETE } from '@/app/api/account/route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { resolveApiKey } from '@/lib/api-keys';
import { listSocialAccounts, deleteSocialAccount, getEncryptedTokensByIds, type SocialAccountRecord } from '@/lib/social-accounts';
import { syncAccountProfile } from '@/lib/account-profile-sync';
import { DisconnectAccountResponseSchema, ListSocialAccountsResponseSchema } from '@/lib/contracts/accounts';
import { TimeoutError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { cancelNativeOnAccountDisconnect } from '@/lib/native/sync-actions';

function mockSession(userId = 'u1') {
  vi.mocked(createSupabaseServerClient).mockResolvedValue({
    auth: {
      getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: userId } }, error: null }),
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'sb-token' } }, error: null }),
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: userId } }, error: null }),
    },
  } as never);
}

describe('GET /api/account', () => {
  beforeEach(() => {
    vi.mocked(createSupabaseServerClient).mockReset();
    vi.mocked(listSocialAccounts).mockReset();
    vi.mocked(syncAccountProfile).mockReset();
    vi.mocked(getEncryptedTokensByIds).mockReset();
    vi.mocked(syncAccountProfile).mockImplementation(async (_supabase: unknown, _userId: string, rec: SocialAccountRecord) => rec);
  });

  it('returns 401 when no session', async () => {
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: { getClaims: vi.fn().mockResolvedValue({ data: null, error: { message: 'no' } }) },
    } as never);

    const res = await GET(new Request('http://localhost/api/account'));
    expect(res.status).toBe(401);
    const body = (await res.json()) as { authenticated: boolean };
    expect(body.authenticated).toBe(false);
  });

  function mockThreespeakSession(parked: { data: unknown; error: { message: string } | null }) {
    const filter = vi.fn(async () => parked);
    const eqStatus = vi.fn(() => ({ filter }));
    const eqUser = vi.fn(() => ({ eq: eqStatus }));
    const select = vi.fn(() => ({ eq: eqUser }));
    const from = vi.fn(() => ({ select }));
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'u1' } }, error: null }),
        getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'sb-token' } }, error: null }),
      },
      from,
    } as never);
    vi.mocked(listSocialAccounts).mockResolvedValue([
      {
        id: 'rec-1',
        provider: '3speak',
        providerAccountId: 'projeto-europa',
        accountName: 'Projeto Europa',
        createdAt: '2024-01-01T00:00:00.000Z',
        lastUsedAt: '2024-02-01T00:00:00.000Z',
        accountMetadata: {},
      },
      {
        id: 'rec-2',
        provider: '3speak',
        providerAccountId: 'alice',
        accountName: 'Alice',
        createdAt: '2024-01-01T00:00:00.000Z',
        lastUsedAt: '2024-02-01T00:00:00.000Z',
        accountMetadata: {},
      },
    ] as never);
    return { from, select, eqUser, eqStatus, filter };
  }

  it('marks a 3Speak account paused when a publishing slot is parked on RC quota', async () => {
    const query = mockThreespeakSession({
      data: [{
        publish_outcomes: [
          { provider: '3speak', accountId: 'projeto-europa', code: 'rc_quota', status: 'retrying' },
          { provider: '3speak', accountId: 'alice', code: 'rc_quota', status: 'failed' },
        ],
      }],
      error: null,
    });
    const res = await GET(new Request('http://localhost/api/account'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accounts: Array<{ providerAccountId: string; pausedReason?: string }> };
    expect(ListSocialAccountsResponseSchema.safeParse(body).success).toBe(true);
    expect(body.accounts[0]).toMatchObject({ providerAccountId: 'projeto-europa', pausedReason: 'rc_quota' });
    expect(body.accounts[1]).not.toHaveProperty('pausedReason');
    expect(query.from).toHaveBeenCalledWith('scheduled_posts');
    expect(query.eqUser).toHaveBeenCalledWith('user_id', 'u1');
    expect(query.eqStatus).toHaveBeenCalledWith('status', 'publishing');
    expect(query.filter).toHaveBeenCalledWith('publish_outcomes', 'cs', '[{"code":"rc_quota","status":"retrying"}]');
  });

  it('lists 3Speak accounts without the badge when the parked lookup fails', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => '');
    mockThreespeakSession({ data: null, error: { message: 'db down' } });
    const res = await GET(new Request('http://localhost/api/account'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accounts: Array<Record<string, unknown>> };
    expect(body.accounts).toHaveLength(2);
    expect(body.accounts[0]).not.toHaveProperty('pausedReason');
    expect(warn).toHaveBeenCalledWith(
      '[ACCOUNT] RC quota paused lookup failed, listing accounts without the badge',
      expect.objectContaining({ reason: 'db down' }),
    );
  });

  it('maps youtube accounts with statistics', async () => {
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'u1' } }, error: null }),
        getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'sb-token' } }, error: null }),
      },
    } as never);
    vi.mocked(listSocialAccounts).mockResolvedValue([
      {
        id: 'rec-1',
        provider: 'youtube',
        providerAccountId: 'chan-1',
        accountName: 'My Channel',
        createdAt: '2024-01-01T00:00:00.000Z',
        lastUsedAt: '2024-02-01T00:00:00.000Z',
        accountMetadata: {
          thumbnail: 'thumb.png',
          customUrl: '@mychannel',
          statistics: { subscriberCount: '100', viewCount: '999', videoCount: '7' },
        },
      },
    ] as never);

    const res = await GET(new Request('http://localhost/api/account'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      authenticated: boolean;
      accounts: Array<{ provider: string; channelId: string; statistics?: { subscriberCount: string; viewCount: string } }>;
    };
    expect(body.authenticated).toBe(true);
    expect(ListSocialAccountsResponseSchema.safeParse(body).success).toBe(true);
    expect(body.accounts).toHaveLength(1);
    expect(body.accounts[0].provider).toBe('youtube');
    expect(body.accounts[0].channelId).toBe('chan-1');
    expect(body.accounts[0].statistics).toEqual({
      subscriberCount: '100',
      viewCount: '999',
      videoCount: '7',
      hiddenSubscriberCount: undefined,
    });
  });

  it('maps instagram accounts with defaults for missing metadata', async () => {
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'u1' } }, error: null }),
        getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'sb-token' } }, error: null }),
      },
    } as never);
    vi.mocked(listSocialAccounts).mockResolvedValue([
      {
        id: 'rec-2',
        provider: 'instagram',
        providerAccountId: 'ig-1',
        accountName: null,
        createdAt: '2024-01-01T00:00:00.000Z',
        lastUsedAt: null,
        accountMetadata: {},
      },
    ] as never);

    const res = await GET(new Request('http://localhost/api/account'));
    const body = (await res.json()) as {
      accounts: Array<{ provider: string; username: string; lastUsed: number }>;
    };
    expect(body.accounts[0].provider).toBe('instagram');
    expect(body.accounts[0].username).toBe('instagram_user');
    expect(body.accounts[0].lastUsed).toBe(new Date('2024-01-01T00:00:00.000Z').getTime());
  });

  it('does not sync or decrypt profiles on a plain read', async () => {
    mockSession();
    const stale = {
      id: 'rec-read-only', provider: 'instagram', providerAccountId: 'ig-read-only', accountName: 'stale_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stale] as never);

    const res = await GET(new Request('http://localhost/api/account'));

    expect(res.status).toBe(200);
    const body = (await res.json()) as { refreshPending?: boolean; accounts: Array<{ username: string }> };
    expect(body.refreshPending).toBe(true);
    expect(body.accounts[0]?.username).toBe('stale_handle');
    expect(syncAccountProfile).not.toHaveBeenCalled();
    expect(getEncryptedTokensByIds).not.toHaveBeenCalled();
  });

  it('reports no refreshPending for a fresh profile or an explicit refresh', async () => {
    mockSession();
    const fresh = {
      id: 'rec-verified', provider: 'instagram', providerAccountId: 'ig-verified', accountName: 'verified_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null,
      accountMetadata: { profileSyncedAt: new Date().toISOString(), profilePictureUrl: 'https://x.test/p.jpg' },
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([fresh] as never);
    vi.mocked(syncAccountProfile).mockImplementation(async (_supabase: unknown, _userId: string, record: SocialAccountRecord) => ({
      ...record,
      accountMetadata: { ...record.accountMetadata, profileSyncedAt: new Date().toISOString(), profilePictureUrl: 'https://x.test/new.jpg' },
    }) as never);

    const read = await GET(new Request('http://localhost/api/account'));
    const readBody = (await read.json()) as { refreshPending?: boolean };
    expect(readBody.refreshPending).toBe(false);

    const stale = { ...fresh, id: 'rec-stale-explicit', accountMetadata: {} };
    vi.mocked(listSocialAccounts).mockResolvedValue([stale] as never);
    vi.mocked(syncAccountProfile).mockClear();
    const refreshed = await GET(new Request('http://localhost/api/account?refresh=1'));
    expect(syncAccountProfile).toHaveBeenCalledWith(
      expect.anything(), 'u1', stale, expect.objectContaining({ force: true }),
    );
    const refreshedBody = (await refreshed.json()) as {
      refreshPending?: boolean;
      accounts: Array<{ recordId: string }>;
    };
    expect(refreshedBody.accounts.map((account) => account.recordId)).toEqual(['rec-stale-explicit']);
    expect(refreshedBody.refreshPending).toBe(false);
  });

  it('holds the in-flight guard while an explicit refresh runs', async () => {
    mockSession('u-inflight');
    const stored = {
      id: 'rec-refresh-flight', provider: 'instagram', providerAccountId: 'ig-refresh-flight', accountName: 'flight_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stored] as never);
    let release: () => void = () => undefined;
    vi.mocked(syncAccountProfile).mockImplementation(() => new Promise((resolve) => {
      release = () => resolve(stored as never);
    }));

    const refreshing = GET(new Request('http://localhost/api/account?refresh=1'));
    await vi.waitFor(() => {
      expect(syncAccountProfile).toHaveBeenCalledTimes(1);
    });

    const implicit = await GET(new Request('http://localhost/api/account'));
    const implicitBody = (await implicit.json()) as { refreshPending?: boolean };
    expect(implicitBody.refreshPending).toBe(true);
    expect(syncAccountProfile).toHaveBeenCalledTimes(1);

    release();
    await refreshing;
  });

  it('excludes a row whose explicit refresh just failed from refreshPending', async () => {
    mockSession();
    const stale = {
      id: 'rec-refresh-failed', provider: 'instagram', providerAccountId: 'ig-refresh-failed', accountName: 'old_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stale] as never);
    vi.mocked(syncAccountProfile).mockRejectedValue(new Error('provider exploded'));
    vi.mocked(recordProfileSyncFailure).mockClear();

    const res = await GET(new Request('http://localhost/api/account?refresh=1'));

    expect(res.status).toBe(200);
    const body = (await res.json()) as { refreshPending?: boolean; accounts: Array<{ username: string }> };
    expect(body.accounts[0].username).toBe('old_handle');
    expect(body.refreshPending).toBe(false);
    expect(recordProfileSyncFailure).not.toHaveBeenCalled();
  });

  it('writes the terminal marker when an explicit refresh times out', async () => {
    mockSession('u-timeout');
    const stale = {
      id: 'rec-refresh-timeout', provider: 'instagram', providerAccountId: 'ig-refresh-timeout', accountName: 'timeout_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stale] as never);
    const timeout = new TimeoutError('Operation timed out after 15000ms', 15_000);
    vi.mocked(syncAccountProfile).mockRejectedValue(timeout);
    vi.mocked(recordProfileSyncFailure).mockClear();

    const res = await GET(new Request('http://localhost/api/account?refresh=1'));

    expect(res.status).toBe(200);
    const body = (await res.json()) as { refreshPending?: boolean; accounts: Array<{ username: string }> };
    expect(body.accounts[0].username).toBe('timeout_handle');
    expect(body.refreshPending).toBe(false);
    expect(recordProfileSyncFailure).toHaveBeenCalledWith(expect.anything(), 'u-timeout', stale, timeout);
  });

  it('keeps a row flagged while the failure cooldown holds a dead credential, and only then', async () => {
    mockSession();
    const recent = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const row = (id: string, metadata: Record<string, unknown>) => ({
      id, provider: 'youtube', providerAccountId: `ch-${id}`, accountName: id,
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: metadata,
    });
    vi.mocked(listSocialAccounts).mockResolvedValue([
      row('rec-held-401', { profileSyncFailedAt: recent, profileSyncFailedReason: 'unauthorized' }),
      row('rec-held-decrypt', { profileSyncFailedAt: recent, profileSyncFailedReason: 'TokenDecryptError' }),
      row('rec-held-transient', { profileSyncFailedAt: recent, profileSyncFailedReason: 'Error' }),
      row('rec-expired-401', { profileSyncFailedAt: old, profileSyncFailedReason: 'unauthorized' }),
    ] as never);

    const res = await GET(new Request('http://localhost/api/account'));
    const body = (await res.json()) as { accounts: Array<{ recordId: string; status: string }> };
    const status = (id: string) => body.accounts.find((account) => account.recordId === id)?.status;
    expect(status('rec-held-401')).toBe('error');
    expect(status('rec-held-decrypt')).toBe('error');
    expect(status('rec-held-transient')).toBe('ok');
    expect(status('rec-expired-401')).toBe('ok');
  });

  it('says why a broken account needs a reconnect, and only for broken accounts', async () => {
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'u1' } }, error: null }),
        getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'sb-token' } }, error: null }),
      },
    } as never);
    const row = (id: string, needsReconnect: boolean, reason?: string) => ({
      id, provider: 'instagram', providerAccountId: `ig-${id}`, accountName: id, needsReconnect,
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null,
      accountMetadata: reason === undefined ? {} : { profileSyncFailedReason: reason },
    });
    vi.mocked(listSocialAccounts).mockResolvedValue([
      row('revoked', true, 'unauthorized'),
      row('unreadable', true, 'TokenDecryptError'),
      row('unclassified', true, 'TimeoutError'),
      row('no-reason', true),
      row('healthy', false, 'unauthorized'),
      row('email', false, 'email_not_verified'),
    ] as never);

    const res = await GET(new Request('http://localhost/api/account'));
    const body = (await res.json()) as { accounts: Array<{ recordId: string; status: string; statusReason?: string }> };
    expect(body.accounts.find((account) => account.recordId === 'email')?.status).toBe('error');
    expect(Object.fromEntries(body.accounts.map((account) => [account.recordId, account.statusReason]))).toEqual({
      revoked: 'unauthorized',
      unreadable: 'token_undecryptable',
      unclassified: undefined,
      'no-reason': undefined,
      healthy: undefined,
      email: 'email_not_verified',
    });
  });

  it('maps bluesky accounts with did and handle (nao vira instagram)', async () => {
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'u1' } }, error: null }),
        getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'sb-token' } }, error: null }),
      },
    } as never);
    vi.mocked(listSocialAccounts).mockResolvedValue([
      {
        id: 'rec-3',
        provider: 'bluesky',
        providerAccountId: 'did:plc:abc123',
        accountName: 'eu.bsky.social',
        createdAt: '2024-01-01T00:00:00.000Z',
        lastUsedAt: null,
        accountMetadata: {},
      },
    ] as never);

    const res = await GET(new Request('http://localhost/api/account'));
    const body = (await res.json()) as {
      accounts: Array<{ provider: string; did: string; handle: string; igUserId?: string }>;
    };
    expect(body.accounts).toHaveLength(1);
    expect(body.accounts[0].provider).toBe('bluesky');
    expect(body.accounts[0].did).toBe('did:plc:abc123');
    expect(body.accounts[0].handle).toBe('eu.bsky.social');
    expect(body.accounts[0].igUserId).toBeUndefined();
  });

  it('maps linkedin accounts with providerAccountId and metadata', async () => {
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'u1' } }, error: null }),
        getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'sb-token' } }, error: null }),
      },
    } as never);
    vi.mocked(listSocialAccounts).mockResolvedValue([
      {
        id: 'rec-4',
        provider: 'linkedin',
        providerAccountId: 'urn:li:organization:123',
        accountName: 'Minha Página',
        createdAt: '2024-01-01T00:00:00.000Z',
        lastUsedAt: null,
        accountMetadata: { kind: 'organization', name: 'Minha Página' },
      },
    ] as never);

    const res = await GET(new Request('http://localhost/api/account'));
    const body = (await res.json()) as {
      accounts: Array<{
        provider: string;
        providerAccountId: string;
        accountName: string | null;
        accountMetadata?: { kind?: string };
      }>;
    };
    expect(body.accounts).toHaveLength(1);
    expect(body.accounts[0].provider).toBe('linkedin');
    expect(body.accounts[0].providerAccountId).toBe('urn:li:organization:123');
    expect(body.accounts[0].accountName).toBe('Minha Página');
    expect(body.accounts[0].accountMetadata?.kind).toBe('organization');
  });

  it('descarta registro com provider desconhecido e mantém o resto da lista', async () => {
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'u1' } }, error: null }),
        getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'sb-token' } }, error: null }),
      },
    } as never);
    vi.mocked(listSocialAccounts).mockResolvedValue([
      {
        id: 'rec-5',
        provider: 'tiktok',
        providerAccountId: 'tt-1',
        accountName: null,
        createdAt: '2024-01-01T00:00:00.000Z',
        lastUsedAt: null,
        accountMetadata: {},
      },
      {
        id: 'rec-6',
        provider: 'youtube',
        providerAccountId: 'chan-2',
        accountName: 'Canal Bom',
        createdAt: '2024-01-01T00:00:00.000Z',
        lastUsedAt: null,
        accountMetadata: {},
      },
    ] as never);

    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await GET(new Request('http://localhost/api/account'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accounts: Array<{ provider: string }> };
    expect(body.accounts).toHaveLength(1);
    expect(body.accounts[0]?.provider).toBe('youtube');
    expect(consoleError).toHaveBeenCalledWith(
      '[ACCOUNT] Dropped a row with an unknown provider',
      expect.objectContaining({ recordId: 'rec-5', provider: 'tiktok' }),
    );
    consoleError.mockRestore();
  });

  it('aceita API key pessoal via Authorization Bearer (MCP)', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue({} as never);
    vi.mocked(resolveApiKey).mockResolvedValue({
      userId: 'u1',
      keyId: 'key-1',
    });
    vi.mocked(listSocialAccounts).mockResolvedValue([
      {
        id: 'rec-1',
        provider: 'youtube',
        providerAccountId: 'chan-1',
        accountName: 'My Channel',
        createdAt: '2024-01-01T00:00:00.000Z',
        lastUsedAt: null,
        accountMetadata: {},
      },
    ] as never);

    const req = new Request('http://localhost:3434/api/account', {
      headers: { Authorization: 'Bearer post-engineer_test123' },
    });
    const res = await GET(req);

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      authenticated: boolean;
      accounts: Array<{ provider: string; channelId: string }>;
    };
    expect(body.authenticated).toBe(true);
    expect(ListSocialAccountsResponseSchema.safeParse(body).success).toBe(true);
    expect(body.accounts).toHaveLength(1);
    expect(body.accounts[0].channelId).toBe('chan-1');
    expect(listSocialAccounts).toHaveBeenCalledWith(expect.anything(), 'u1', undefined, expect.any(AbortSignal));
  });

  it('retorna 401 com API key inválida', async () => {
    vi.mocked(createSupabaseServiceClient).mockReturnValue({} as never);
    vi.mocked(resolveApiKey).mockResolvedValue(null);

    const req = new Request('http://localhost:3434/api/account', {
      headers: { Authorization: 'Bearer post-engineer_invalid' },
    });
    const res = await GET(req);

    expect(res.status).toBe(401);
    expect(listSocialAccounts).not.toHaveBeenCalled();
  });

  it('returns the refreshed profile in the same response for an explicit refresh', async () => {
    mockSession();
    const stored = {
      id: 'rec-explicit', provider: 'instagram', providerAccountId: 'ig-explicit', accountName: 'old_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: { profilePictureUrl: 'https://x.test/old.jpg' },
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stored] as never);
    vi.mocked(syncAccountProfile).mockResolvedValue({
      ...stored, accountName: 'new_handle', accountMetadata: { profilePictureUrl: 'https://x.test/new.jpg' },
    } as never);

    const res = await GET(new Request('http://localhost/api/account?refresh=1'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accounts: Array<{ username: string; profilePictureUrl?: string }> };
    expect(body.accounts[0].username).toBe('new_handle');
    expect(body.accounts[0].profilePictureUrl).toBe('https://x.test/new.jpg');
    expect(syncAccountProfile).toHaveBeenCalledWith(expect.anything(), 'u1', stored, expect.objectContaining({ force: true }));
  });

  it('flags a dead credential in the same response for an explicit refresh', async () => {
    mockSession();
    const stored = {
      id: 'rec-dead-explicit', provider: 'youtube', providerAccountId: 'chan-dead-explicit', accountName: 'dead_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stored] as never);
    vi.mocked(syncAccountProfile).mockRejectedValue(Object.assign(new Error('YOUTUBE_CHANNEL_FAILED: status 401'), { status: 401 }));
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => 'test-log-id');
    try {
      const res = await GET(new Request('http://localhost/api/account?refresh=1'));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { accounts: Array<{ recordId: string; status?: string }> };
      expect(body.accounts.find((account) => account.recordId === 'rec-dead-explicit')?.status).toBe('error');
      expect(errorSpy).toHaveBeenCalledWith(
        '[ACCOUNT] Profile sync failed, keeping the stored profile',
        expect.anything(),
        { recordId: 'rec-dead-explicit', provider: 'youtube' },
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('does not drop an explicit refresh while a sync is in flight', async () => {
    mockSession();
    const stored = {
      id: 'rec-flight', provider: 'instagram', providerAccountId: 'ig-flight', accountName: 'flight_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stored] as never);
    const heldToken = startProfileSync('u1', Date.now());
    expect(heldToken).not.toBeNull();
    try {
      const res = await GET(new Request('http://localhost/api/account?refresh=1'));
      expect(res.status).toBe(200);
      expect(syncAccountProfile).toHaveBeenCalledWith(
        expect.anything(), 'u1', stored, expect.objectContaining({ force: true }),
      );
    } finally {
      if (heldToken !== null) finishProfileSync('u1', heldToken);
    }
  });

  it('queues nothing when every row is inside a credential cooldown', async () => {
    mockSession('u-cooldown');
    const held = {
      id: 'rec-held', provider: 'instagram', providerAccountId: 'ig-held', accountName: 'held_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null,
      accountMetadata: { profileSyncFailedAt: new Date().toISOString(), profileSyncFailedReason: 'token_undecryptable' },
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([held] as never);

    const res = await GET(new Request('http://localhost/api/account'));

    const body = (await res.json()) as { refreshPending?: boolean };
    expect(body.refreshPending).toBe(false);
    expect(syncAccountProfile).not.toHaveBeenCalled();
    expect(getEncryptedTokensByIds).not.toHaveBeenCalled();
  });

  it('queues nothing for a list of fresh profiles', async () => {
    mockSession('u-fresh');
    const fresh = {
      id: 'rec-fresh', provider: 'instagram', providerAccountId: 'ig-fresh', accountName: 'fresh_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null,
      accountMetadata: { profileSyncedAt: new Date().toISOString(), profilePictureUrl: 'https://x.test/p.jpg' },
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([fresh] as never);

    const res = await GET(new Request('http://localhost/api/account'));

    const body = (await res.json()) as { refreshPending?: boolean };
    expect(body.refreshPending).toBe(false);
    expect(syncAccountProfile).not.toHaveBeenCalled();
    expect(getEncryptedTokensByIds).not.toHaveBeenCalled();
  });

  it('reports pending without a credential check for a stale probe-only row', async () => {
    mockSession('u-probe');
    const probeOnly = {
      id: 'rec-telegram', provider: 'telegram', providerAccountId: 'tg-1', accountName: 'probe_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([probeOnly] as never);

    const res = await GET(new Request('http://localhost/api/account'));

    const body = (await res.json()) as { refreshPending?: boolean };
    expect(body.refreshPending).toBe(true);
    expect(syncAccountProfile).not.toHaveBeenCalled();
    expect(getEncryptedTokensByIds).not.toHaveBeenCalled();
  });

  it('queues nothing for a probe-only row whose credential check is fresh', async () => {
    mockSession('u-probe-fresh');
    const probeOnly = {
      id: 'rec-telegram-fresh', provider: 'telegram', providerAccountId: 'tg-2', accountName: 'probe_fresh',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null,
      accountMetadata: { profileSyncedAt: new Date().toISOString() },
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([probeOnly] as never);

    const res = await GET(new Request('http://localhost/api/account'));

    const body = (await res.json()) as { refreshPending?: boolean };
    expect(body.refreshPending).toBe(false);
    expect(syncAccountProfile).not.toHaveBeenCalled();
    expect(getEncryptedTokensByIds).not.toHaveBeenCalled();
  });

  it('returns 408 LIST_TIMEOUT when the list query times out', async () => {
    mockSession();
    vi.mocked(listSocialAccounts).mockImplementation(() => new Promise<never>(() => {}));
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => 'test-log-id');
    vi.useFakeTimers();
    try {
      const pending = GET(new Request('http://localhost/api/account'));
      const settled = vi.fn();
      pending.then(settled, settled);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(settled).toHaveBeenCalled();
      const res = await pending;
      expect(res.status).toBe(408);
      const listSignal = vi.mocked(listSocialAccounts).mock.calls[0]?.[3] as AbortSignal | undefined;
      expect(listSignal?.aborted).toBe(true);
      const body = (await res.json()) as { authenticated: boolean; accounts: unknown[]; message: string; error: string };
      expect(body).toEqual({ authenticated: false, accounts: [], message: 'Failed to list accounts.', error: 'LIST_TIMEOUT' });
      expect(errorSpy).toHaveBeenCalledWith(
        '[ACCOUNT] Failed to list accounts',
        expect.objectContaining({ name: 'TimeoutError', timeoutMs: 10_000 }),
      );
    } finally {
      vi.useRealTimers();
      errorSpy.mockRestore();
    }
  });

  it('returns 500 when listSocialAccounts throws', async () => {
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: {
        getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: 'u1' } }, error: null }),
        getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'sb-token' } }, error: null }),
      },
    } as never);
    const listError = new Error('db fail');
    vi.mocked(listSocialAccounts).mockRejectedValue(listError);
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => 'test-log-id');
    try {
      const res = await GET(new Request('http://localhost/api/account'));
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('LIST_ERROR');
      expect(errorSpy).toHaveBeenCalledWith('[ACCOUNT] Failed to list accounts', listError);
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe('DELETE /api/account', () => {
  beforeEach(() => {
    vi.mocked(createSupabaseServerClient).mockReset();
    vi.mocked(deleteSocialAccount).mockReset();
    vi.mocked(resolveApiKey).mockReset();
  });

  function deleteRequest(params: string): Request {
    return new Request(`http://localhost/api/account?${params}`, { method: 'DELETE' });
  }

  it('returns 401 when no session', async () => {
    vi.mocked(createSupabaseServerClient).mockResolvedValue({
      auth: { getClaims: vi.fn().mockResolvedValue({ data: null, error: { message: 'no' } }) },
    } as never);

    const res = await DELETE(deleteRequest('provider=youtube&providerAccountId=ch1'));
    expect(res.status).toBe(401);
    expect(deleteSocialAccount).not.toHaveBeenCalled();
  });

  it('returns 400 when provider is missing', async () => {
    mockSession();
    const res = await DELETE(deleteRequest('providerAccountId=ch1'));
    expect(res.status).toBe(400);
    expect(deleteSocialAccount).not.toHaveBeenCalled();
  });

  it('returns 400 when providerAccountId is missing', async () => {
    mockSession();
    const res = await DELETE(deleteRequest('provider=youtube'));
    expect(res.status).toBe(400);
    expect(deleteSocialAccount).not.toHaveBeenCalled();
  });

  it('returns 400 for an unknown provider', async () => {
    mockSession();
    const res = await DELETE(deleteRequest('provider=myspace&providerAccountId=x'));
    expect(res.status).toBe(400);
    expect(deleteSocialAccount).not.toHaveBeenCalled();
  });

  it('deletes the account and returns success', async () => {
    mockSession('u1');
    vi.mocked(deleteSocialAccount).mockResolvedValue(undefined);

    const res = await DELETE(deleteRequest('provider=youtube&providerAccountId=chan-1'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean };
    expect(body.success).toBe(true);
    expect(DisconnectAccountResponseSchema.safeParse(body).success).toBe(true);
    expect(deleteSocialAccount).toHaveBeenCalledTimes(1);
    const args = vi.mocked(deleteSocialAccount).mock.calls[0];
    expect(args[1]).toBe('u1');
    expect(args[2]).toBe('youtube');
    expect(args[3]).toBe('chan-1');
  });

  it('cancels the items scheduled on the network before the account is disconnected', async () => {
    mockSession('u1');
    vi.mocked(deleteSocialAccount).mockResolvedValue(undefined);
    vi.mocked(cancelNativeOnAccountDisconnect).mockClear();
    let accountsWhenCancelled = -1;
    vi.mocked(cancelNativeOnAccountDisconnect).mockImplementationOnce(async () => {
      accountsWhenCancelled = vi.mocked(deleteSocialAccount).mock.calls.length;
      return { refusal: null, stillScheduled: [] };
    });

    const res = await DELETE(deleteRequest('provider=youtube&providerAccountId=chan-1'));

    expect(res.status).toBe(200);
    expect(cancelNativeOnAccountDisconnect).toHaveBeenCalledWith('DELETE /api/account', 'u1', 'youtube', 'chan-1');
    expect(accountsWhenCancelled).toBe(0);
  });

  it('ends the live of the account before the account is disconnected', async () => {
    mockSession('u1');
    vi.mocked(deleteSocialAccount).mockResolvedValue(undefined);
    endForAccount.mockClear();
    let accountsWhenEnded = -1;
    endForAccount.mockImplementationOnce(async () => {
      accountsWhenEnded = vi.mocked(deleteSocialAccount).mock.calls.length;
    });

    expect((await DELETE(deleteRequest('provider=kick&providerAccountId=12345'))).status).toBe(200);
    expect(endForAccount).toHaveBeenCalledWith({ userId: 'u1' }, 'kick', '12345');
    expect(accountsWhenEnded).toBe(0);

    await DELETE(deleteRequest('provider=instagram&providerAccountId=ig1'));
    expect(endForAccount).toHaveBeenCalledTimes(1);
  });

  it('keeps the account when the key of its live could not be cleared', async () => {
    mockSession('u1');
    endForAccount.mockRejectedValueOnce(new Error('db fail'));
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => 'test-log-id');
    try {
      expect((await DELETE(deleteRequest('provider=youtube&providerAccountId=chan-1'))).status).toBe(500);
      expect(deleteSocialAccount).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('does not look for scheduled items on a network that has none', async () => {
    mockSession('u1');
    vi.mocked(deleteSocialAccount).mockResolvedValue(undefined);
    vi.mocked(cancelNativeOnAccountDisconnect).mockClear();

    const res = await DELETE(deleteRequest('provider=instagram&providerAccountId=ig1'));

    expect(res.status).toBe(200);
    expect(cancelNativeOnAccountDisconnect).not.toHaveBeenCalled();
  });

  function mockApiKey(userId = 'u1'): void {
    vi.mocked(createSupabaseServiceClient).mockReturnValue({} as never);
    vi.mocked(resolveApiKey).mockResolvedValue({ userId, keyId: 'key-1' });
  }

  function apiKeyDeleteRequest(params: string): Request {
    return new Request(`http://localhost/api/account?${params}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${'post-engineer_'}testkey1234567890` },
    });
  }

  it('keeps the account and its token when the network does not cancel a scheduled post', async () => {
    mockSession('u-native-posts');
    const refusal = NextResponse.json({ success: false, code: 'NATIVE_POSTS_REMAIN', stillScheduled: ['slot-1'] }, { status: 409 });
    vi.mocked(cancelNativeOnAccountDisconnect).mockResolvedValueOnce({ refusal, stillScheduled: ['slot-1'] });

    const res = await DELETE(deleteRequest('provider=youtube&providerAccountId=chan-1'));

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'NATIVE_POSTS_REMAIN', stillScheduled: ['slot-1'] });
    expect(deleteSocialAccount).not.toHaveBeenCalled();
  });

  it('names the posts that stay on the network when the account is disconnected without them', async () => {
    mockSession('u-native-posts');
    vi.mocked(deleteSocialAccount).mockResolvedValue(undefined);
    vi.mocked(cancelNativeOnAccountDisconnect).mockResolvedValueOnce({ refusal: null, stillScheduled: ['slot-1'] });

    const res = await DELETE(deleteRequest('provider=youtube&providerAccountId=chan-1'));

    expect(res.status).toBe(200);
    const body = DisconnectAccountResponseSchema.parse(await res.json());
    expect(body).toEqual({ success: true, stillScheduled: ['slot-1'] });
    expect(deleteSocialAccount).toHaveBeenCalledTimes(1);
  });

  it('allows an API key to disconnect any account of its owner', async () => {
    mockApiKey('u-api-key');
    vi.mocked(deleteSocialAccount).mockResolvedValue(undefined);

    const res = await DELETE(apiKeyDeleteRequest('provider=youtube&providerAccountId=chan-1'));
    expect(res.status).toBe(200);
    expect(deleteSocialAccount).toHaveBeenCalledTimes(1);
  });

  it('returns 500 when deleteSocialAccount throws', async () => {
    mockSession();
    const deleteError = new Error('db fail');
    vi.mocked(deleteSocialAccount).mockRejectedValue(deleteError);
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => 'test-log-id');
    try {
      const res = await DELETE(deleteRequest('provider=instagram&providerAccountId=ig1'));
      expect(res.status).toBe(500);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe('DELETE_ERROR');
      expect(errorSpy).toHaveBeenCalledWith('[ACCOUNT] Failed to disconnect account', deleteError);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
