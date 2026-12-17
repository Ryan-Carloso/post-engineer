import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(),
}));

vi.mock('@/lib/social-accounts', () => ({
  listSocialAccounts: vi.fn(),
  deleteSocialAccount: vi.fn(),
  getEncryptedTokensByIds: vi.fn(),
}));

vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return {
    ...actual,
    after: vi.fn((task: unknown) => { if (typeof task === 'function') void task(); }),
  };
});

vi.mock('@/lib/account-profile-sync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/account-profile-sync')>();
  return {
    syncAccountProfile: vi.fn(),
    credentialFailureHeld: actual.credentialFailureHeld,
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

vi.mock('@/lib/native/sync-actions', () => ({
  cancelNativeOnAccountDisconnect: vi.fn(async () => undefined),
}));

vi.mock('@/lib/persona-publishing-accounts', () => ({
  listAccountBoundPersonaIds: vi.fn(),
}));

import { after } from 'next/server';
import { recordProfileSyncFailure } from '@/lib/account-profile-sync';
import { GET, DELETE } from '@/app/api/account/route';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { resolveApiKey } from '@/lib/api-keys';
import { listSocialAccounts, deleteSocialAccount, getEncryptedTokensByIds, type SocialAccountRecord } from '@/lib/social-accounts';
import { syncAccountProfile } from '@/lib/account-profile-sync';
import { DisconnectAccountResponseSchema, ListSocialAccountsResponseSchema } from '@/lib/contracts/accounts';
import { TokenDecryptError } from '@/lib/token-crypto';
import { TIMEOUT_CONFIG } from '@/lib/timeout';
import { AccountNotFoundError, TimeoutError } from '@/lib/errors';
import { logger } from '@/lib/logger';
import { cancelNativeOnAccountDisconnect } from '@/lib/native/sync-actions';
import { listAccountBoundPersonaIds } from '@/lib/persona-publishing-accounts';

function mockSession(userId = 'u1') {
  vi.mocked(createSupabaseServerClient).mockResolvedValue({
    auth: {
      getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: userId } }, error: null }),
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'sb-token' } }, error: null }),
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

  it('reads every account ciphertext once and hands it to the profile sync', async () => {
    mockSession();
    const one = { id: 'rec-1', provider: 'instagram', providerAccountId: 'ig-1', accountName: 'one', createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {} };
    const two = { id: 'rec-2', provider: 'youtube', providerAccountId: 'yt-1', accountName: 'two', createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {} };
    vi.mocked(listSocialAccounts).mockResolvedValue([one, two] as never);
    const tokensById = new Map([['rec-1', 'e1'], ['rec-2', 'e2']]);
    vi.mocked(getEncryptedTokensByIds).mockResolvedValue(tokensById);

    await GET(new Request('http://localhost/api/account'));

    await vi.waitFor(() => {
      expect(getEncryptedTokensByIds).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(getEncryptedTokensByIds).mock.calls[0]?.[2]).toEqual(['rec-1', 'rec-2']);
    await vi.waitFor(() => {
      expect(syncAccountProfile).toHaveBeenCalledWith(expect.anything(), 'u1', one, expect.objectContaining({ tokensById }));
    });
    expect(syncAccountProfile).toHaveBeenCalledTimes(2);
  });

  it('reports refreshPending when the read queues a profile sync', async () => {
    mockSession();
    const stale = {
      id: 'rec-pending', provider: 'instagram', providerAccountId: 'ig-pending', accountName: 'pending_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stale] as never);
    vi.mocked(syncAccountProfile).mockResolvedValue(stale as never);

    const res = await GET(new Request('http://localhost/api/account'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { refreshPending?: boolean };
    expect(body.refreshPending).toBe(true);
    await vi.waitFor(() => {
      expect(syncAccountProfile).toHaveBeenCalledTimes(1);
    });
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

  it('reports refreshPending while the queued profile sync is still running', async () => {
    mockSession();
    const stored = {
      id: 'rec-inflight', provider: 'instagram', providerAccountId: 'ig-inflight', accountName: 'inflight_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {} as Record<string, unknown>,
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stored] as never);
    let finishSync: () => void = () => undefined;
    vi.mocked(syncAccountProfile).mockImplementation(() => new Promise((resolve) => {
      finishSync = () => resolve(stored as never);
    }));

    const stale = await GET(new Request('http://localhost/api/account'));
    const staleBody = (await stale.json()) as { refreshPending?: boolean };
    expect(staleBody.refreshPending).toBe(true);
    await vi.waitFor(() => {
      expect(syncAccountProfile).toHaveBeenCalledTimes(1);
    });

    const during = await GET(new Request('http://localhost/api/account'));
    const duringBody = (await during.json()) as { refreshPending?: boolean };
    expect(duringBody.refreshPending).toBe(true);
    expect(syncAccountProfile).toHaveBeenCalledTimes(1);

    finishSync();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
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

  it('returns the stored Instagram profile, then the refreshed one on the next read', async () => {
    mockSession();
    const stored = {
      id: 'rec-3', provider: 'instagram', providerAccountId: 'ig-3', accountName: 'old_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: { profilePictureUrl: 'https://x.test/old.jpg' },
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stored] as never);
    vi.mocked(syncAccountProfile).mockImplementation(async (_supabase: unknown, _userId: string, record: SocialAccountRecord) => {
      const refreshed = {
        ...record, accountName: 'new_handle', accountMetadata: { ...record.accountMetadata, profilePictureUrl: 'https://x.test/new.jpg' },
      };
      Object.assign(stored, refreshed);
      return refreshed as never;
    });

    const res = await GET(new Request('http://localhost/api/account'));
    const body = (await res.json()) as { accounts: Array<{ username: string; profilePictureUrl?: string }> };
    expect(body.accounts[0].username).toBe('old_handle');
    expect(body.accounts[0].profilePictureUrl).toBe('https://x.test/old.jpg');
    await vi.waitFor(() => {
      expect(syncAccountProfile).toHaveBeenCalledWith(expect.anything(), 'u1', stored, expect.objectContaining({ force: false }));
    });

    const again = await GET(new Request('http://localhost/api/account'));
    const next = (await again.json()) as { accounts: Array<{ username: string; profilePictureUrl?: string }> };
    expect(next.accounts[0].username).toBe('new_handle');
    expect(next.accounts[0].profilePictureUrl).toBe('https://x.test/new.jpg');
  });

  it('keeps the stored Instagram profile when the sync fails', async () => {
    mockSession();
    vi.mocked(listSocialAccounts).mockResolvedValue([{
      id: 'rec-4', provider: 'instagram', providerAccountId: 'ig-4', accountName: 'kept_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    }] as never);
    const syncError = new Error('token revoked');
    vi.mocked(syncAccountProfile).mockRejectedValue(syncError);
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => 'test-log-id');

    try {
      const res = await GET(new Request('http://localhost/api/account'));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { accounts: Array<{ username: string }> };
      expect(body.accounts[0].username).toBe('kept_handle');
      await vi.waitFor(() => {
        expect(errorSpy).toHaveBeenCalledWith(
          '[ACCOUNT] Profile sync failed, keeping the stored profile',
          syncError,
          { recordId: 'rec-4', provider: 'instagram' },
        );
      });
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('keeps the first response ok when the background sync fails with a credential error, then flags that row', async () => {
    mockSession();
    const broken = {
      id: 'rec-broken', provider: 'youtube', providerAccountId: 'chan-broken', accountName: 'Broken Channel',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    const healthy = {
      id: 'rec-ok', provider: 'instagram', providerAccountId: 'ig-ok', accountName: 'ok_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([broken, healthy] as never);
    vi.mocked(syncAccountProfile).mockImplementation(async (_supabase: unknown, _userId: string, rec: SocialAccountRecord) => {
      if (rec.id === 'rec-broken') {
        rec.accountMetadata.profileSyncFailedAt = new Date().toISOString();
        rec.accountMetadata.profileSyncFailedReason = 'token_undecryptable';
        throw new TokenDecryptError('Invalid authentication tag length: 2');
      }
      return rec;
    });
    vi.mocked(recordProfileSyncFailure).mockClear();

    const res = await GET(new Request('http://localhost/api/account'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accounts: Array<{ recordId: string; status?: string }> };
    expect(body.accounts).toHaveLength(2);
    expect(body.accounts.find((account) => account.recordId === 'rec-broken')?.status).toBe('ok');
    expect(body.accounts.find((account) => account.recordId === 'rec-ok')?.status).toBe('ok');
    await vi.waitFor(() => {
      expect(syncAccountProfile).toHaveBeenCalledTimes(2);
    });
    expect(recordProfileSyncFailure).not.toHaveBeenCalled();

    const again = await GET(new Request('http://localhost/api/account'));
    const next = (await again.json()) as { accounts: Array<{ recordId: string; status?: string }> };
    expect(next.accounts.find((account) => account.recordId === 'rec-broken')?.status).toBe('error');
    expect(next.accounts.find((account) => account.recordId === 'rec-ok')?.status).toBe('ok');
  });

  it('keeps Rumble, 3Speak and LinkedIn-org rows ok on the first response when their background sync fails', async () => {
    mockSession();
    const rumble = {
      id: 'rec-rumble', provider: 'rumble', providerAccountId: 'chan-1', accountName: 'chan-1',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    const threespeak = {
      id: 'rec-3speak', provider: '3speak', providerAccountId: 'alice', accountName: 'alice',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    const linkedinOrg = {
      id: 'rec-li-org', provider: 'linkedin', providerAccountId: 'urn:li:organization:123', accountName: 'Company Inc',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: { kind: 'organization', name: 'Company Inc' },
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([rumble, threespeak, linkedinOrg] as never);
    vi.mocked(syncAccountProfile).mockImplementation(async (_supabase: unknown, _userId: string, rec: SocialAccountRecord) => {
      if (rec.id === 'rec-li-org') return rec;
      throw new TokenDecryptError('Invalid authentication tag length: 2');
    });
    const syncErrors = vi.fn();
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation((message: string, error?: unknown, context?: unknown) => {
      if (message === '[ACCOUNT] Profile sync failed, keeping the stored profile') syncErrors(error, context);
      return 'test-log-id';
    });

    const res = await GET(new Request('http://localhost/api/account'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accounts: Array<{ recordId: string; status?: string }> };
    expect(body.accounts).toHaveLength(3);
    expect(body.accounts.find((account) => account.recordId === 'rec-rumble')?.status).toBe('ok');
    expect(body.accounts.find((account) => account.recordId === 'rec-3speak')?.status).toBe('ok');
    expect(body.accounts.find((account) => account.recordId === 'rec-li-org')?.status).toBe('ok');
    await vi.waitFor(() => {
      expect(syncAccountProfile).toHaveBeenCalledTimes(3);
    });
    expect(syncErrors).toHaveBeenCalledTimes(2);
    expect(syncErrors).toHaveBeenCalledWith(expect.any(TokenDecryptError), { recordId: 'rec-rumble', provider: 'rumble' });
    expect(syncErrors).toHaveBeenCalledWith(expect.any(TokenDecryptError), { recordId: 'rec-3speak', provider: '3speak' });
    errorSpy.mockRestore();
  });

  it('keeps revoked credentials ok on the first response while the background sync runs', async () => {
    mockSession();
    const revoked401 = {
      id: 'rec-401', provider: 'youtube', providerAccountId: 'chan-401', accountName: 'Revoked 401',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    const revokedBsky = {
      id: 'rec-bsky', provider: 'bluesky', providerAccountId: 'did:plc:dead', accountName: 'dead.bsky.social',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([revoked401, revokedBsky] as never);
    vi.mocked(syncAccountProfile).mockImplementation(async (_supabase: unknown, _userId: string, rec: SocialAccountRecord) => {
      rec.accountMetadata.profileSyncFailedAt = new Date().toISOString();
      rec.accountMetadata.profileSyncFailedReason = 'unauthorized';
      if (rec.id === 'rec-401') throw Object.assign(new Error('YOUTUBE_CHANNEL_FAILED: status 401'), { status: 401 });
      throw Object.assign(new Error('invalid_credentials'), { name: 'BlueskyError', code: 'invalid_credentials' });
    });

    const res = await GET(new Request('http://localhost/api/account'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accounts: Array<{ recordId: string; status?: string }> };
    expect(body.accounts.find((account) => account.recordId === 'rec-401')?.status).toBe('ok');
    expect(body.accounts.find((account) => account.recordId === 'rec-bsky')?.status).toBe('ok');
    await vi.waitFor(() => {
      expect(syncAccountProfile).toHaveBeenCalledTimes(2);
    });

    const again = await GET(new Request('http://localhost/api/account'));
    const next = (await again.json()) as { accounts: Array<{ recordId: string; status?: string }> };
    expect(next.accounts.find((account) => account.recordId === 'rec-401')?.status).toBe('error');
    expect(next.accounts.find((account) => account.recordId === 'rec-bsky')?.status).toBe('error');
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

  it('leaves transient sync failures unflagged so the card keeps its disconnect action', async () => {
    mockSession();
    const outage = {
      id: 'rec-502', provider: 'threads', providerAccountId: '42', accountName: 'ana',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    const dbHiccup = {
      id: 'rec-db', provider: 'youtube', providerAccountId: 'chan-db', accountName: 'DB Channel',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    const unknown = {
      id: 'rec-unknown', provider: 'instagram', providerAccountId: 'ig-x', accountName: 'unknown_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([outage, dbHiccup, unknown] as never);
    vi.mocked(syncAccountProfile).mockImplementation(async (_supabase: unknown, _userId: string, rec: SocialAccountRecord) => {
      if (rec.id === 'rec-502') throw Object.assign(new Error('THREADS_PROFILE_FAILED: status 502'), { status: 502 });
      if (rec.id === 'rec-db') throw new Error('Failed to get social account: connection refused');
      throw new Error('boom');
    });

    const res = await GET(new Request('http://localhost/api/account'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accounts: Array<{ recordId: string; status?: string }> };
    expect(body.accounts).toHaveLength(3);
    expect(body.accounts.find((account) => account.recordId === 'rec-502')?.status).toBe('ok');
    expect(body.accounts.find((account) => account.recordId === 'rec-db')?.status).toBe('ok');
    expect(body.accounts.find((account) => account.recordId === 'rec-unknown')?.status).toBe('ok');
  });

  it('marks a persisted needs_reconnect row as error even when profile sync succeeds', async () => {
    mockSession();
    const dead = {
      id: 'rec-dead', provider: 'bluesky', providerAccountId: 'did:plc:dead', accountName: 'dead.bsky.social',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {}, needsReconnect: true,
    };
    const healthy = {
      id: 'rec-ok', provider: 'youtube', providerAccountId: 'chan-ok', accountName: 'Healthy',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {}, needsReconnect: false,
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([dead, healthy] as never);

    const res = await GET(new Request('http://localhost/api/account'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accounts: Array<{ recordId: string; status?: string; handle?: string }> };
    expect(body.accounts.find((account) => account.recordId === 'rec-dead')?.status).toBe('error');
    expect(body.accounts.find((account) => account.recordId === 'rec-ok')?.status).toBe('ok');
    expect(JSON.stringify(body)).not.toContain('invalid_credentials');
  });

  it('leaves a row deleted mid-list unflagged: a missing row is not a dead token', async () => {
    mockSession();
    vi.mocked(listSocialAccounts).mockResolvedValue([{
      id: 'rec-gone', provider: 'youtube', providerAccountId: 'chan-gone', accountName: 'Gone Channel',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    }] as never);
    vi.mocked(syncAccountProfile).mockRejectedValue(
      new AccountNotFoundError('Social account not found for youtube/chan-gone'),
    );

    const res = await GET(new Request('http://localhost/api/account'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accounts: Array<{ recordId: string; status?: string }> };
    expect(body.accounts).toHaveLength(1);
    expect(body.accounts[0].status).toBe('ok');
  });

  it('logs the original sync error as the cause, not its message string', async () => {
    mockSession();
    vi.mocked(listSocialAccounts).mockResolvedValue([{
      id: 'rec-yt', provider: 'youtube', providerAccountId: 'chan-9', accountName: 'kept_channel',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    }] as never);
    const syncError = new Error('Invalid authentication tag length: 2');
    vi.mocked(syncAccountProfile).mockRejectedValue(syncError);
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => 'test-log-id');
    try {
      const res = await GET(new Request('http://localhost/api/account'));
      expect(res.status).toBe(200);
      await vi.waitFor(() => {
        expect(errorSpy).toHaveBeenCalledWith(
          '[ACCOUNT] Profile sync failed, keeping the stored profile',
          syncError,
          { recordId: 'rec-yt', provider: 'youtube' },
        );
      });
    } finally {
      errorSpy.mockRestore();
    }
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
      personaIds: null,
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

  it('responds before the background sync finishes, then frees the in-flight guard', async () => {
    mockSession('u-gate');
    const stored = {
      id: 'rec-gate', provider: 'instagram', providerAccountId: 'ig-gate', accountName: 'gate_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stored] as never);
    const releases: Array<() => void> = [];
    vi.mocked(syncAccountProfile).mockImplementation((_supabase: unknown, _userId: string, rec: SocialAccountRecord) =>
      new Promise<SocialAccountRecord>((resolve) => {
        releases.push(() => resolve(rec));
      }),
    );

    const res = await GET(new Request('http://localhost/api/account'));
    expect(res.status).toBe(200);
    await vi.waitFor(() => {
      expect(syncAccountProfile).toHaveBeenCalledTimes(1);
    });
    expect(releases).toHaveLength(1);
    const body = (await res.json()) as { accounts: Array<{ username: string }> };
    expect(body.accounts[0]?.username).toBe('gate_handle');

    releases[0]?.();
    await vi.waitFor(async () => {
      await GET(new Request('http://localhost/api/account'));
      expect(syncAccountProfile).toHaveBeenCalledTimes(2);
    }, { timeout: 5_000 });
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

  it('does not drop an explicit refresh while a sync is in flight, and still skips duplicate reads', async () => {
    mockSession();
    const stored = {
      id: 'rec-flight', provider: 'instagram', providerAccountId: 'ig-flight', accountName: 'flight_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stored] as never);
    let syncCalls = 0;
    vi.mocked(syncAccountProfile).mockImplementation(async (_supabase: unknown, _userId: string, rec: SocialAccountRecord) => {
      syncCalls += 1;
      if (syncCalls === 1) return new Promise<SocialAccountRecord>(() => undefined);
      return rec as never;
    });
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => 'test-log-id');
    vi.useFakeTimers();
    try {
      await GET(new Request('http://localhost/api/account'));
      await vi.advanceTimersByTimeAsync(0);
      expect(syncAccountProfile).toHaveBeenCalledTimes(1);

      await GET(new Request('http://localhost/api/account'));
      await vi.advanceTimersByTimeAsync(0);
      expect(syncAccountProfile).toHaveBeenCalledTimes(1);

      const refreshed = await GET(new Request('http://localhost/api/account?refresh=1'));
      await vi.advanceTimersByTimeAsync(0);
      expect(refreshed.status).toBe(200);
      expect(syncAccountProfile).toHaveBeenCalledTimes(2);
      expect(syncAccountProfile).toHaveBeenLastCalledWith(
        expect.anything(), 'u1', stored, expect.objectContaining({ force: true }),
      );

      await vi.advanceTimersByTimeAsync(15_000);
      expect(errorSpy).toHaveBeenCalledWith(
        '[ACCOUNT] Profile sync failed, keeping the stored profile',
        expect.objectContaining({ name: 'TimeoutError' }),
        { recordId: 'rec-flight', provider: 'instagram' },
      );
    } finally {
      vi.useRealTimers();
      errorSpy.mockRestore();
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

  it('reports pending and queues a credential check for a stale probe-only row', async () => {
    mockSession('u-probe');
    const probeOnly = {
      id: 'rec-telegram', provider: 'telegram', providerAccountId: 'tg-1', accountName: 'probe_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([probeOnly] as never);
    vi.mocked(syncAccountProfile).mockResolvedValue(probeOnly as never);

    const res = await GET(new Request('http://localhost/api/account'));

    const body = (await res.json()) as { refreshPending?: boolean };
    expect(body.refreshPending).toBe(true);
    await vi.waitFor(() => {
      expect(syncAccountProfile).toHaveBeenCalledWith(
        expect.anything(),
        'u-probe',
        expect.objectContaining({ provider: 'telegram' }),
        expect.objectContaining({ force: false }),
      );
    });
  });

  it('reports the dead credential on the next read once the queued probe writes its marker', async () => {
    mockSession('u-probe-dead');
    const probeOnly = {
      id: 'rec-telegram-dead', provider: 'telegram', providerAccountId: 'tg-3', accountName: 'probe_dead',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {} as Record<string, unknown>,
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([probeOnly] as never);

    const first = await GET(new Request('http://localhost/api/account'));
    expect(((await first.json()) as { refreshPending?: boolean }).refreshPending).toBe(true);
    await vi.waitFor(() => {
      expect(syncAccountProfile).toHaveBeenCalledTimes(1);
    });

    probeOnly.accountMetadata.profileSyncFailedAt = new Date().toISOString();
    probeOnly.accountMetadata.profileSyncFailedReason = 'TokenDecryptError';

    await vi.waitFor(async () => {
      const second = await GET(new Request('http://localhost/api/account'));
      const body = (await second.json()) as {
        refreshPending?: boolean;
        accounts: Array<{ recordId: string; status: string }>;
      };
      expect(body.refreshPending).toBe(false);
      expect(body.accounts.find((account) => account.recordId === 'rec-telegram-dead')?.status).toBe('error');
    });
    expect(syncAccountProfile).toHaveBeenCalledTimes(1);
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

  it('starts a new sync once a dropped background callback goes stale', async () => {
    mockSession();
    const stored = {
      id: 'rec-dropped', provider: 'instagram', providerAccountId: 'ig-dropped', accountName: 'dropped_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stored] as never);
    vi.mocked(syncAccountProfile).mockResolvedValue(stored as never);

    vi.useFakeTimers();
    try {
      vi.mocked(after).mockImplementation(() => undefined);
      await GET(new Request('http://localhost/api/account'));
      await vi.advanceTimersByTimeAsync(0);
      expect(syncAccountProfile).not.toHaveBeenCalled();

      vi.setSystemTime(Date.now() + 2 * TIMEOUT_CONFIG.ACCOUNT_PROFILE_SYNC_TIMEOUT + 5_000 + 1);
      vi.mocked(after).mockImplementation((task) => { if (typeof task === 'function') void task(); });
      await GET(new Request('http://localhost/api/account'));
      await vi.advanceTimersByTimeAsync(0);
      expect(syncAccountProfile).toHaveBeenCalledTimes(1);
    } finally {
      vi.mocked(after).mockImplementation((task) => { if (typeof task === 'function') void task(); });
      vi.useRealTimers();
    }
  });

  it('still syncs every account when the batched token read hangs', async () => {
    mockSession();
    const stored = {
      id: 'rec-tokens', provider: 'instagram', providerAccountId: 'ig-tokens', accountName: 'token_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stored] as never);
    vi.mocked(getEncryptedTokensByIds).mockImplementation(() => new Promise<never>(() => undefined));
    vi.mocked(syncAccountProfile).mockResolvedValue(stored as never);
    vi.useFakeTimers();
    try {
      const res = await GET(new Request('http://localhost/api/account'));
      expect(res.status).toBe(200);

      await vi.advanceTimersByTimeAsync(15_000);
      expect(syncAccountProfile).toHaveBeenCalledWith(
        expect.anything(), 'u1', stored, expect.objectContaining({ tokensById: undefined }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the stored profile when a single profile sync times out', async () => {
    mockSession();
    vi.mocked(listSocialAccounts).mockResolvedValue([{
      id: 'rec-slow', provider: 'instagram', providerAccountId: 'ig-slow', accountName: 'slow_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    }] as never);
    vi.mocked(syncAccountProfile).mockImplementation(() => new Promise<never>(() => {}));
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => 'test-log-id');
    vi.useFakeTimers();
    try {
      const pending = GET(new Request('http://localhost/api/account'));
      const settled = vi.fn();
      pending.then(settled, settled);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(settled).toHaveBeenCalled();
      const res = await pending;
      expect(res.status).toBe(200);
      const body = (await res.json()) as { accounts: Array<{ username: string }> };
      expect(body.accounts[0].username).toBe('slow_handle');
      expect(errorSpy).toHaveBeenCalledWith(
        '[ACCOUNT] Profile sync failed, keeping the stored profile',
        expect.objectContaining({ name: 'TimeoutError', timeoutMs: 15_000 }),
        { recordId: 'rec-slow', provider: 'instagram' },
      );
      expect(recordProfileSyncFailure).toHaveBeenCalledWith(
        expect.anything(),
        'u1',
        expect.objectContaining({ id: 'rec-slow' }),
        expect.objectContaining({ name: 'TimeoutError' }),
      );
    } finally {
      vi.useRealTimers();
      errorSpy.mockRestore();
    }
  });

  it('returns both stored profiles at once while the stuck sync times out in the background', async () => {
    mockSession();
    const stuck = {
      id: 'rec-stuck', provider: 'instagram', providerAccountId: 'ig-stuck', accountName: 'stuck_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    const fast = {
      id: 'rec-fast', provider: 'instagram', providerAccountId: 'ig-fast', accountName: 'old_handle',
      createdAt: '2024-01-01T00:00:00.000Z', lastUsedAt: null, accountMetadata: {},
    };
    vi.mocked(listSocialAccounts).mockResolvedValue([stuck, fast] as never);
    vi.mocked(syncAccountProfile).mockImplementation(async (_supabase: unknown, _userId: string, rec: SocialAccountRecord) => {
      if (rec.id === 'rec-stuck') return new Promise<never>(() => {});
      return { ...rec, accountName: 'fresh_handle', accountMetadata: { profilePictureUrl: 'https://x.test/fresh.jpg' } } as never;
    });
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => 'test-log-id');
    vi.useFakeTimers();
    try {
      const pending = GET(new Request('http://localhost/api/account'));
      const settled = vi.fn();
      pending.then(settled, settled);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(settled).toHaveBeenCalled();
      const res = await pending;
      expect(res.status).toBe(200);
      const body = (await res.json()) as { accounts: Array<{ username: string; profilePictureUrl?: string }> };
      expect(body.accounts).toHaveLength(2);
      expect(body.accounts.map((account) => account.username)).toEqual(['stuck_handle', 'old_handle']);
      expect(body.accounts.find((account) => account.username === 'fresh_handle')).toBeUndefined();
      expect(errorSpy).toHaveBeenCalledWith(
        '[ACCOUNT] Profile sync failed, keeping the stored profile',
        expect.objectContaining({ name: 'TimeoutError', timeoutMs: 15_000 }),
        { recordId: 'rec-stuck', provider: 'instagram' },
      );
      const stuckCall = vi.mocked(syncAccountProfile).mock.calls.find((call) => call[2].id === 'rec-stuck');
      expect((stuckCall?.[3] as { signal?: AbortSignal } | undefined)?.signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
      errorSpy.mockRestore();
    }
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
    vi.mocked(listAccountBoundPersonaIds).mockReset();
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
    });

    const res = await DELETE(deleteRequest('provider=youtube&providerAccountId=chan-1'));

    expect(res.status).toBe(200);
    expect(cancelNativeOnAccountDisconnect).toHaveBeenCalledWith('DELETE /api/account', 'u1', 'youtube', 'chan-1');
    expect(accountsWhenCancelled).toBe(0);
  });

  it('does not look for scheduled items on a network that has none', async () => {
    mockSession('u1');
    vi.mocked(deleteSocialAccount).mockResolvedValue(undefined);
    vi.mocked(cancelNativeOnAccountDisconnect).mockClear();

    const res = await DELETE(deleteRequest('provider=instagram&providerAccountId=ig1'));

    expect(res.status).toBe(200);
    expect(cancelNativeOnAccountDisconnect).not.toHaveBeenCalled();
  });

  function mockApiKey(personaIds: string[] | null, userId = 'u1'): void {
    vi.mocked(createSupabaseServiceClient).mockReturnValue({} as never);
    vi.mocked(resolveApiKey).mockResolvedValue({ userId, keyId: 'key-1', personaIds });
  }

  function apiKeyDeleteRequest(params: string): Request {
    return new Request(`http://localhost/api/account?${params}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${'post-engineer_'}testkey1234567890` },
    });
  }

  it('denies a persona-scoped key disconnecting an account bound only to another persona', async () => {
    mockApiKey(['persona-a'], 'u-scoped-deny-b');
    vi.mocked(listAccountBoundPersonaIds).mockResolvedValue(['persona-b']);
    vi.mocked(deleteSocialAccount).mockResolvedValue(undefined);

    const res = await DELETE(apiKeyDeleteRequest('provider=youtube&providerAccountId=chan-1'));
    expect(res.status).toBe(403);
    const body = (await res.json()) as { success: boolean; error: string };
    expect(body.error).toBe('PERSONA_SCOPE_DENIED');
    expect(deleteSocialAccount).not.toHaveBeenCalled();
  });

  it('denies an empty-scope key disconnecting an unbound account', async () => {
    mockApiKey([], 'u-scoped-empty');
    vi.mocked(listAccountBoundPersonaIds).mockResolvedValue([]);
    vi.mocked(deleteSocialAccount).mockResolvedValue(undefined);

    const res = await DELETE(apiKeyDeleteRequest('provider=youtube&providerAccountId=chan-1'));
    expect(res.status).toBe(403);
    expect(deleteSocialAccount).not.toHaveBeenCalled();
  });

  it('allows a persona-scoped key to disconnect an account bound only to its persona', async () => {
    mockApiKey(['persona-a'], 'u-scoped-allow');
    vi.mocked(listAccountBoundPersonaIds).mockResolvedValue(['persona-a']);
    vi.mocked(deleteSocialAccount).mockResolvedValue(undefined);

    const res = await DELETE(apiKeyDeleteRequest('provider=youtube&providerAccountId=chan-1'));
    expect(res.status).toBe(200);
    expect(deleteSocialAccount).toHaveBeenCalledTimes(1);
  });

  it('allows an unscoped key to disconnect any account without a binding lookup', async () => {
    mockApiKey(null, 'u-unscoped-key');
    vi.mocked(listAccountBoundPersonaIds).mockResolvedValue(['persona-b']);
    vi.mocked(deleteSocialAccount).mockResolvedValue(undefined);

    const res = await DELETE(apiKeyDeleteRequest('provider=youtube&providerAccountId=chan-1'));
    expect(res.status).toBe(200);
    expect(listAccountBoundPersonaIds).not.toHaveBeenCalled();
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
