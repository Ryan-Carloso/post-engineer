import { describe, it, expect, vi, beforeEach } from 'vitest';

const { sources } = vi.hoisted(() => ({
  sources: {} as Record<string, { pictureKey: string; applies: ReturnType<typeof vi.fn>; fetch: ReturnType<typeof vi.fn> }>,
}));
vi.mock('@/lib/account-profile-sources', () => ({ PROFILE_SOURCES: sources }));
vi.mock('@/lib/social-accounts', () => ({
  updateSocialAccountMetadata: vi.fn(),
  getSocialAccountTokens: vi.fn(),
}));
vi.mock('@/lib/account-profile-telemetry', () => ({
  reportProfileFetched: vi.fn(),
  reportProfileFetchFailed: vi.fn(),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/owner-alert-mail', () => ({ notifyAccountBreak: vi.fn(() => Promise.resolve()) }));

import {
  credentialFailureHeld,
  isCredentialSyncFailure,
  profileSyncPending,
  recordProfileSyncFailure,
  ACCOUNT_PROFILE_SYNC_MAX_AGE_MS,
  ACCOUNT_PROFILE_SYNC_FAILURE_COOLDOWN_MS,
  mergeProfileMetadata,
  profileNeedsSync,
  syncAccountProfile,
} from '@/lib/account-profile-sync';
import { logger } from '@/lib/logger';
import { pictureUrlExpired, pictureUrlExpiresAt } from '@/lib/account-display-diagnostics';
import { updateSocialAccountMetadata, getSocialAccountTokens, type SocialAccountRecord } from '@/lib/social-accounts';
import { encryptTokens, TokenDecryptError } from '@/lib/token-crypto';
import { TimeoutError } from '@/lib/errors';
import { reportProfileFetched, reportProfileFetchFailed } from '@/lib/account-profile-telemetry';
import { notifyAccountBreak } from '@/lib/owner-alert-mail';

const NOW = new Date('2026-11-06T12:00:00.000Z');
const supabase = {} as never;
const hexSeconds = (ms: number): string => Math.floor(ms / 1000).toString(16);
const FRESH_PIC = `https://scontent.cdninstagram.com/p.jpg?oe=${hexSeconds(NOW.getTime() + 86_400_000)}`;
const EXPIRED_PIC = `https://scontent.cdninstagram.com/p.jpg?oe=${hexSeconds(NOW.getTime() - 1000)}`;
const RECENT = new Date(NOW.getTime() - 60_000).toISOString();
const STALE = new Date(NOW.getTime() - ACCOUNT_PROFILE_SYNC_MAX_AGE_MS - 1).toISOString();
const TEN_MINUTES_AGO = new Date(NOW.getTime() - 10 * 60_000).toISOString();
const TWO_HOURS_AGO = new Date(NOW.getTime() - 2 * ACCOUNT_PROFILE_SYNC_FAILURE_COOLDOWN_MS).toISOString();

function record(overrides: Partial<SocialAccountRecord> = {}, metadata: Record<string, unknown> = {}): SocialAccountRecord {
  return {
    id: 'rec-1',
    userId: 'u1',
    provider: 'instagram',
    providerAccountId: 'ig-1',
    accountName: 'old_handle',
    accountMetadata: { profilePictureUrl: FRESH_PIC, profileSyncedAt: RECENT, ...metadata },
    tokenExpiresAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastUsedAt: null,
    ...overrides,
    needsReconnect: overrides.needsReconnect ?? false,
  };
}

describe('pictureUrlExpired', () => {
  it('is true only when the oe timestamp is in the past', () => {
    const nowMs = NOW.getTime();
    expect(pictureUrlExpired(EXPIRED_PIC, nowMs)).toBe(true);
    expect(pictureUrlExpired(FRESH_PIC, nowMs)).toBe(false);
  });

  it('is false for URLs without oe or unparseable URLs', () => {
    const nowMs = NOW.getTime();
    expect(pictureUrlExpired('https://cdn.bsky.app/a.jpg', nowMs)).toBe(false);
    expect(pictureUrlExpired('https://x.test/p.jpg?oe=', nowMs)).toBe(false);
    expect(pictureUrlExpired('not a url', nowMs)).toBe(false);
  });

  it('reports the expiry timestamp only for a signed URL', () => {
    expect(pictureUrlExpiresAt(EXPIRED_PIC)).toBe(NOW.getTime() - 1000);
    expect(pictureUrlExpiresAt(FRESH_PIC)).toBe(NOW.getTime() + 86_400_000);
    expect(pictureUrlExpiresAt('https://cdn.bsky.app/a.jpg')).toBeNull();
    expect(pictureUrlExpiresAt('not a url')).toBeNull();
  });
});

describe('profileNeedsSync', () => {
  it('is false for a row synced within the max age with a valid picture', () => {
    expect(profileNeedsSync(record(), 'profilePictureUrl', NOW)).toBe(false);
  });

  it('is false for a recently synced row without a picture (the account may have none)', () => {
    expect(profileNeedsSync(record({}, { profilePictureUrl: undefined }), 'profilePictureUrl', NOW)).toBe(false);
  });

  it('is true when the row was never synced or the stamp is unparseable', () => {
    expect(profileNeedsSync(record({}, { profileSyncedAt: undefined }), 'profilePictureUrl', NOW)).toBe(true);
    expect(profileNeedsSync(record({}, { profileSyncedAt: 'garbage' }), 'profilePictureUrl', NOW)).toBe(true);
  });

  it('is true past the max age and false exactly at it', () => {
    expect(profileNeedsSync(record({}, { profileSyncedAt: STALE }), 'profilePictureUrl', NOW)).toBe(true);
    const edge = new Date(NOW.getTime() - ACCOUNT_PROFILE_SYNC_MAX_AGE_MS).toISOString();
    expect(profileNeedsSync(record({}, { profileSyncedAt: edge }), 'profilePictureUrl', NOW)).toBe(false);
  });

  it('is true when the picture under the given key expired', () => {
    expect(profileNeedsSync(record({}, { profilePictureUrl: EXPIRED_PIC }), 'profilePictureUrl', NOW)).toBe(true);
    expect(profileNeedsSync(record({}, { avatar: EXPIRED_PIC }), 'profilePictureUrl', NOW)).toBe(false);
  });

  it('is false when the picture expired before the last sync, so a sync cannot replace it', () => {
    const syncedAfterExpiry = new Date(NOW.getTime() - 500).toISOString();
    expect(
      profileNeedsSync(record({}, { profilePictureUrl: EXPIRED_PIC, profileSyncedAt: syncedAfterExpiry }), 'profilePictureUrl', NOW),
    ).toBe(false);
  });

  it('is false inside the failure cooldown, even when the row was never synced', () => {
    expect(
      profileNeedsSync(record({}, { profileSyncedAt: undefined, profileSyncFailedAt: TEN_MINUTES_AGO }), 'profilePictureUrl', NOW),
    ).toBe(false);
  });

  it('is false inside the failure cooldown, even when the picture expired', () => {
    expect(
      profileNeedsSync(record({}, { profilePictureUrl: EXPIRED_PIC, profileSyncFailedAt: TEN_MINUTES_AGO }), 'profilePictureUrl', NOW),
    ).toBe(false);
  });

  it('is true once the failure cooldown has passed', () => {
    expect(
      profileNeedsSync(record({}, { profileSyncedAt: undefined, profileSyncFailedAt: TWO_HOURS_AGO }), 'profilePictureUrl', NOW),
    ).toBe(true);
  });

  it('is true exactly at the cooldown boundary', () => {
    const boundary = new Date(NOW.getTime() - ACCOUNT_PROFILE_SYNC_FAILURE_COOLDOWN_MS).toISOString();
    expect(
      profileNeedsSync(record({}, { profileSyncedAt: undefined, profileSyncFailedAt: boundary }), 'profilePictureUrl', NOW),
    ).toBe(true);
  });

  it('ignores an unparseable or non-string failure marker', () => {
    expect(
      profileNeedsSync(record({}, { profileSyncedAt: undefined, profileSyncFailedAt: 'garbage' }), 'profilePictureUrl', NOW),
    ).toBe(true);
    expect(
      profileNeedsSync(record({}, { profileSyncedAt: undefined, profileSyncFailedAt: 42 }), 'profilePictureUrl', NOW),
    ).toBe(true);
  });
});

describe('mergeProfileMetadata', () => {
  it('overwrites only returned fields and stamps the sync time', () => {
    const merged = mergeProfileMetadata(
      { name: 'Kept', profilePictureUrl: 'old', other: 1 },
      { accountName: 'x', pictureUrl: 'new', metadata: { name: null, profilePictureUrl: 'new', followersCount: undefined } },
      NOW,
    );
    expect(merged).toEqual({ name: 'Kept', profilePictureUrl: 'new', other: 1, profileSyncedAt: NOW.toISOString() });
  });

  it('removes the failure marker keys on success', () => {
    const merged = mergeProfileMetadata(
      { profilePictureUrl: 'old', profileSyncFailedAt: TEN_MINUTES_AGO, profileSyncFailedReason: 'Error' },
      { accountName: null, pictureUrl: null, metadata: {} },
      NOW,
    );
    expect(merged).toEqual({ profilePictureUrl: 'old', profileSyncedAt: NOW.toISOString() });
  });

  it('keeps the unverified email notice, which a profile read cannot disprove', () => {
    const merged = mergeProfileMetadata(
      { avatar: 'old', profileSyncFailedAt: TEN_MINUTES_AGO, profileSyncFailedReason: 'email_not_verified' },
      { accountName: null, pictureUrl: null, metadata: {} },
      NOW,
    );
    expect(merged).toEqual({ avatar: 'old', profileSyncedAt: NOW.toISOString(), profileSyncFailedReason: 'email_not_verified' });
  });
});

describe('syncAccountProfile', () => {
  beforeEach(() => {
    for (const key of Object.keys(sources)) delete sources[key];
    sources.instagram = { pictureKey: 'profilePictureUrl', applies: vi.fn(() => true), fetch: vi.fn() };
    sources.hashnode = { pictureKey: 'profilePictureUrl', applies: vi.fn(() => false), fetch: vi.fn() };
    sources.bluesky = { pictureKey: 'avatar', applies: vi.fn(() => true), fetch: vi.fn() };
    sources['3speak'] = { pictureKey: 'profilePictureUrl', applies: vi.fn(() => true), fetch: vi.fn() };
    vi.mocked(updateSocialAccountMetadata).mockReset();
    vi.mocked(updateSocialAccountMetadata).mockResolvedValue(undefined);
    vi.mocked(getSocialAccountTokens).mockReset();
    vi.mocked(getSocialAccountTokens).mockResolvedValue({ tokens: { access_token: 'x' }, account: record() } as never);
    vi.mocked(reportProfileFetched).mockReset();
    vi.mocked(reportProfileFetchFailed).mockReset();
    vi.mocked(logger.info).mockClear();
    vi.mocked(logger.error).mockClear();
    vi.mocked(notifyAccountBreak).mockClear();
  });

  it('returns the record untouched when no sync is needed', async () => {
    const rec = record();
    expect(await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).toBe(rec);
    expect(sources.instagram.fetch).not.toHaveBeenCalled();
  });

  it('probes a batched ciphertext instead of re-reading the account', async () => {
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const rec = record();
    const encrypted = encryptTokens({ access_token: 'batched' }, {
      purpose: 'social-account-tokens',
      userId: 'u1',
      provider: rec.provider,
      accountId: rec.providerAccountId,
    });
    expect(
      await syncAccountProfile(supabase, 'u1', rec, {
        now: () => NOW,
        tokensById: new Map([[rec.id, encrypted]]),
      }),
    ).toBe(rec);
    expect(sources.instagram.fetch).not.toHaveBeenCalled();
    expect(vi.mocked(getSocialAccountTokens)).not.toHaveBeenCalled();
  });

  it('falls back to a per-account read when the batch has no row for the account', async () => {
    const rec = record();
    expect(
      await syncAccountProfile(supabase, 'u1', rec, {
        now: () => NOW,
        tokensById: new Map([['other-account', 'v1.x.y.z']]),
      }),
    ).toBe(rec);
    expect(vi.mocked(getSocialAccountTokens)).toHaveBeenCalledWith(supabase, 'u1', 'instagram', 'ig-1');
  });

  it('marks an account whose batched ciphertext cannot be decrypted', async () => {
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const rec = record();
    await expect(
      syncAccountProfile(supabase, 'u1', rec, {
        now: () => NOW,
        tokensById: new Map([[rec.id, 'v1.bad.bad.bad']]),
      }),
    ).rejects.toBeInstanceOf(TokenDecryptError);
    expect(sources.instagram.fetch).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).toHaveBeenCalledWith(
      'instagram',
      'sync',
      expect.any(TokenDecryptError),
    );
    expect(updateSocialAccountMetadata).toHaveBeenCalledWith(
      supabase,
      'u1',
      'instagram',
      'ig-1',
      expect.objectContaining({ profileSyncFailedReason: 'token_undecryptable' }),
    );
  });

  it('probes instead of fetching a row the source does not apply to, even when stale', async () => {
    sources.instagram.applies.mockReturnValue(false);
    const rec = record({}, { profileSyncedAt: STALE });
    const verified = await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW });
    expect(sources.instagram.fetch).not.toHaveBeenCalled();
    expect(vi.mocked(getSocialAccountTokens)).toHaveBeenCalledWith(supabase, 'u1', 'instagram', 'ig-1');
    expect(verified.accountMetadata.profileSyncedAt).toBe(NOW.toISOString());
  });

  it('returns an unknown-provider row untouched without consulting the sources map', async () => {
    const rec = record({ provider: 'mastodon' as never }, { profileSyncedAt: STALE });
    expect(await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).toBe(rec);
    expect(sources.instagram.applies).not.toHaveBeenCalled();
    expect(sources.instagram.fetch).not.toHaveBeenCalled();
  });

  it('passes the batched access token to the profile fetch on a stale row', async () => {
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    sources.instagram.fetch.mockResolvedValue({ accountName: 'new_handle', pictureUrl: null, metadata: {} });
    const rec = record({}, { profileSyncedAt: STALE });
    const encrypted = encryptTokens({ access_token: 'batched-token' }, {
      purpose: 'social-account-tokens',
      userId: 'u1',
      provider: rec.provider,
      accountId: rec.providerAccountId,
    });
    await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW, tokensById: new Map([[rec.id, encrypted]]) });
    expect(sources.instagram.fetch).toHaveBeenCalledWith(supabase, 'u1', rec, 'batched-token');
  });

  it('persists a rename and a new picture on a stale row and reports the change', async () => {
    sources.instagram.fetch.mockResolvedValue({
      accountName: 'new_handle',
      pictureUrl: 'https://x.test/new.jpg',
      metadata: { username: 'new_handle', profilePictureUrl: 'https://x.test/new.jpg' },
    });
    const rec = record({}, { profileSyncedAt: STALE });

    const result = await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW });

    expect(sources.instagram.fetch).toHaveBeenCalledWith(supabase, 'u1', rec);
    const metadata = { username: 'new_handle', profilePictureUrl: 'https://x.test/new.jpg', profileSyncedAt: NOW.toISOString() };
    expect(updateSocialAccountMetadata).toHaveBeenCalledWith(supabase, 'u1', 'instagram', 'ig-1', metadata, 'new_handle');
    expect(result).toEqual({ ...rec, accountName: 'new_handle', accountMetadata: metadata });
    expect(reportProfileFetched).toHaveBeenCalledWith(
      'instagram',
      'sync',
      { accountName: 'new_handle', pictureUrl: 'https://x.test/new.jpg', metadata: expect.any(Object) },
      { accountName: 'old_handle', pictureUrl: FRESH_PIC },
    );
  });

  it('writes nothing when the profile fetch resolves after the signal aborts', async () => {
    const controller = new AbortController();
    sources.instagram.fetch.mockImplementation(async () => {
      controller.abort();
      return {
        accountName: 'new_handle',
        pictureUrl: 'https://x.test/new.jpg',
        metadata: { username: 'new_handle', profilePictureUrl: 'https://x.test/new.jpg' },
      };
    });
    const rec = record({}, { profileSyncedAt: STALE });
    const result = await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW, signal: controller.signal });
    expect(result).toBe(rec);
    expect(updateSocialAccountMetadata).not.toHaveBeenCalled();
  });

  it('writes no failure marker when the profile fetch fails after the signal aborts', async () => {
    const controller = new AbortController();
    const failure = new Error('token revoked');
    sources.instagram.fetch.mockImplementation(async () => {
      controller.abort();
      throw failure;
    });
    const rec = record({}, { profileSyncedAt: STALE });
    await expect(
      syncAccountProfile(supabase, 'u1', rec, { now: () => NOW, signal: controller.signal }),
    ).rejects.toBe(failure);
    expect(updateSocialAccountMetadata).not.toHaveBeenCalled();
  });

  it('keeps the stored name when the provider returns none', async () => {
    sources.instagram.fetch.mockResolvedValue({ accountName: null, pictureUrl: null, metadata: {} });
    const result = await syncAccountProfile(supabase, 'u1', record({}, { profileSyncedAt: undefined }), { now: () => NOW });
    expect(vi.mocked(updateSocialAccountMetadata).mock.calls[0][5]).toBeUndefined();
    expect(result.accountName).toBe('old_handle');
  });

  it('reports, writes the failure marker, and rethrows a provider failure', async () => {
    const failure = new Error('token revoked');
    sources.instagram.fetch.mockRejectedValue(failure);
    const rec = record({}, { profileSyncedAt: STALE });
    await expect(
      syncAccountProfile(supabase, 'u1', rec, { now: () => NOW }),
    ).rejects.toBe(failure);
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('instagram', 'sync', failure);
    expect(updateSocialAccountMetadata).toHaveBeenCalledTimes(1);
    expect(updateSocialAccountMetadata).toHaveBeenCalledWith(
      supabase,
      'u1',
      'instagram',
      'ig-1',
      { profilePictureUrl: FRESH_PIC, profileSyncedAt: STALE, profileSyncFailedAt: NOW.toISOString(), profileSyncFailedReason: 'Error' },
    );
    expect(vi.mocked(updateSocialAccountMetadata).mock.calls[0]).toHaveLength(5);
    expect(notifyAccountBreak).not.toHaveBeenCalled();
  });

  it.each([
    ['a provider 401', { response: { status: 401 }, message: 'Unauthorized' }],
    ['an invalid_credentials code', { name: 'BlueskyError', code: 'invalid_credentials', message: 'invalid_credentials' }],
  ])('marks %s so the next read reports the account as broken', async (_label, failure) => {
    sources.instagram.fetch.mockRejectedValue(failure);
    const rec = record({}, { profileSyncedAt: STALE });
    await expect(
      syncAccountProfile(supabase, 'u1', rec, { now: () => NOW }),
    ).rejects.toBe(failure);

    const metadata = vi.mocked(updateSocialAccountMetadata).mock.calls[0]?.[4] as Record<string, unknown> | undefined;
    expect(metadata).toMatchObject({
      profileSyncFailedAt: NOW.toISOString(),
      profileSyncFailedReason: 'unauthorized',
    });
    expect(credentialFailureHeld({ ...rec, accountMetadata: metadata ?? {} }, NOW)).toBe(true);
  });

  it('logs a failed marker write and still rethrows the original error', async () => {
    const failure = new Error('token revoked');
    sources.instagram.fetch.mockRejectedValue(failure);
    const markerError = new Error('database down');
    vi.mocked(updateSocialAccountMetadata).mockRejectedValueOnce(markerError);
    const rec = record({}, { profileSyncedAt: STALE });
    await expect(
      syncAccountProfile(supabase, 'u1', rec, { now: () => NOW }),
    ).rejects.toBe(failure);
    expect(logger.error).toHaveBeenCalledWith(
      '[ACCOUNT] Profile sync failure marker write failed',
      markerError,
      { recordId: 'rec-1', provider: 'instagram' },
    );
  });

  it('does not re-fetch a row that failed 10 minutes ago and still probes the credential', async () => {
    const rec = record({}, { profileSyncedAt: STALE, profileSyncFailedAt: TEN_MINUTES_AGO, profileSyncFailedReason: 'Error' });
    expect(await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).toBe(rec);
    expect(sources.instagram.fetch).not.toHaveBeenCalled();
    expect(vi.mocked(getSocialAccountTokens)).toHaveBeenCalledWith(supabase, 'u1', 'instagram', 'ig-1');
    expect(updateSocialAccountMetadata).not.toHaveBeenCalled();
  });

  it('flags a cooldown row whose stored token is undecryptable', async () => {
    const failure = new Error('Invalid authentication tag length: 2');
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(failure);
    const rec = record({}, { profileSyncedAt: STALE, profileSyncFailedAt: TEN_MINUTES_AGO, profileSyncFailedReason: 'Error' });
    await expect(
      syncAccountProfile(supabase, 'u1', rec, { now: () => NOW }),
    ).rejects.toBe(failure);
    expect(sources.instagram.fetch).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('instagram', 'sync', failure);
  });

  it('re-fetches a row that failed 2 hours ago and clears the marker', async () => {
    sources.instagram.fetch.mockResolvedValue({ accountName: null, pictureUrl: null, metadata: {} });
    const rec = record({}, { profileSyncedAt: STALE, profileSyncFailedAt: TWO_HOURS_AGO, profileSyncFailedReason: 'Error' });
    const result = await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW });
    expect(sources.instagram.fetch).toHaveBeenCalledTimes(1);
    const written = vi.mocked(updateSocialAccountMetadata).mock.calls[0][4];
    expect(written).not.toHaveProperty('profileSyncFailedAt');
    expect(written).not.toHaveProperty('profileSyncFailedReason');
    expect(result.accountMetadata).not.toHaveProperty('profileSyncFailedAt');
  });

  it('reports the failure telemetry once across two list calls inside the cooldown', async () => {
    const failure = new Error('token revoked');
    sources.instagram.fetch.mockRejectedValue(failure);
    const rec = record({}, { profileSyncedAt: STALE });
    await expect(syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).rejects.toBe(failure);
    const written = vi.mocked(updateSocialAccountMetadata).mock.calls[0][4] as Record<string, unknown>;
    const later = new Date(NOW.getTime() + 10 * 60_000);
    const second = record({}, written);
    expect(await syncAccountProfile(supabase, 'u1', second, { now: () => later })).toBe(second);
    expect(sources.instagram.fetch).toHaveBeenCalledTimes(1);
    expect(reportProfileFetchFailed).toHaveBeenCalledTimes(1);
  });

  it('emails the owner when a profile fetch is unauthorized', async () => {
    const failure = { response: { status: 401 }, message: 'Unauthorized' };
    sources.instagram.fetch.mockRejectedValue(failure);
    const rec = record({}, { profileSyncedAt: STALE });
    await expect(syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).rejects.toBe(failure);
    expect(notifyAccountBreak).toHaveBeenCalledWith({
      userId: 'u1',
      provider: 'instagram',
      accountId: 'ig-1',
      socialAccountId: 'rec-1',
      accountName: 'old_handle',
      error: failure,
    });
  });

  it('logs when the owner email fails', async () => {
    const failure = { response: { status: 401 }, message: 'Unauthorized' };
    sources.instagram.fetch.mockRejectedValue(failure);
    vi.mocked(notifyAccountBreak).mockRejectedValueOnce('boom');
    const rec = record({}, { profileSyncedAt: STALE });
    await expect(syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).rejects.toBe(failure);
    await vi.waitFor(() => {
      expect(logger.error).toHaveBeenCalledWith('[ACCOUNT] Owner alert failed', expect.any(Error));
    });
  });

  it('flags a non-applies row (Hashnode) whose stored token is undecryptable', async () => {
    const failure = new Error('Invalid authentication tag length: 2');
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(failure);
    const rec = record({ provider: 'hashnode', providerAccountId: 'chan-1' }, { profileSyncedAt: STALE });
    await expect(
      syncAccountProfile(supabase, 'u1', rec, { now: () => NOW }),
    ).rejects.toBe(failure);
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('hashnode', 'sync', failure);
    expect(sources.hashnode.fetch).not.toHaveBeenCalled();
    expect(notifyAccountBreak).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'u1',
      provider: 'hashnode',
      accountId: 'chan-1',
      socialAccountId: 'rec-1',
      error: failure,
    }));
  });

  it('stamps the credential check on a non-applies row when the probe decrypts its token', async () => {
    const rec = record({ provider: 'hashnode', providerAccountId: 'chan-1' }, { profileSyncedAt: STALE });
    const verified = await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW });
    expect(vi.mocked(getSocialAccountTokens)).toHaveBeenCalledWith(supabase, 'u1', 'hashnode', 'chan-1');
    expect(sources.hashnode.fetch).not.toHaveBeenCalled();
    expect(updateSocialAccountMetadata).toHaveBeenCalledWith(
      supabase,
      'u1',
      'hashnode',
      'chan-1',
      expect.objectContaining({ profileSyncedAt: NOW.toISOString() }),
    );
    expect(verified.accountMetadata.profileSyncedAt).toBe(NOW.toISOString());
    expect(profileSyncPending(verified, NOW)).toBe(false);
  });

  it('writes a marker when the metadata write fails after a successful fetch', async () => {
    sources.instagram.fetch.mockResolvedValue({ accountName: 'new_handle', pictureUrl: null, metadata: {} });
    const failure = new Error('database down');
    vi.mocked(updateSocialAccountMetadata).mockRejectedValueOnce(failure);
    const rec = record({}, { profileSyncedAt: STALE });

    await expect(syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).rejects.toBe(failure);

    const written = vi.mocked(updateSocialAccountMetadata).mock.calls[1]?.[4] as Record<string, unknown> | undefined;
    expect(written?.profileSyncFailedReason).toBe('Error');
    expect(profileSyncPending({ ...rec, accountMetadata: written ?? {} }, NOW)).toBe(false);
  });

  it('writes a marker when the credential stamp write fails', async () => {
    const failure = new Error('database down');
    vi.mocked(updateSocialAccountMetadata).mockRejectedValueOnce(failure);
    const rec = record({ provider: 'hashnode', providerAccountId: 'chan-1' }, { profileSyncedAt: STALE });

    await expect(syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).rejects.toBe(failure);

    const written = vi.mocked(updateSocialAccountMetadata).mock.calls[1]?.[4] as Record<string, unknown> | undefined;
    expect(written?.profileSyncFailedReason).toBe('Error');
    expect(profileSyncPending({ ...rec, accountMetadata: written ?? {} }, NOW)).toBe(false);
  });

  it('skips the stamp when the caller aborts the probe', async () => {
    const abort = new AbortController();
    abort.abort();
    const rec = record({ provider: 'hashnode', providerAccountId: 'chan-1' }, { profileSyncedAt: STALE });

    expect(await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW, signal: abort.signal })).toBe(rec);
    expect(updateSocialAccountMetadata).not.toHaveBeenCalled();
  });

  it('skips a probe-only row that is fresh or inside the failure cooldown', async () => {
    const fresh = record({ provider: 'hashnode', providerAccountId: 'chan-1' });
    expect(await syncAccountProfile(supabase, 'u1', fresh, { now: () => NOW })).toBe(fresh);
    const cooling = record(
      { provider: 'hashnode', providerAccountId: 'chan-2' },
      { profileSyncedAt: undefined, profileSyncFailedAt: TEN_MINUTES_AGO },
    );
    expect(await syncAccountProfile(supabase, 'u1', cooling, { now: () => NOW })).toBe(cooling);
    expect(vi.mocked(getSocialAccountTokens)).not.toHaveBeenCalled();
    expect(updateSocialAccountMetadata).not.toHaveBeenCalled();
  });

  it('drops an expired stored picture when the fetch returns none, so the row stops reporting pending', async () => {
    sources.instagram.fetch.mockResolvedValue({ accountName: 'same', pictureUrl: null, metadata: { username: 'same' } });
    const rec = record({}, { profileSyncedAt: STALE, profilePictureUrl: EXPIRED_PIC });

    const synced = await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW });

    const written = vi.mocked(updateSocialAccountMetadata).mock.calls[0]?.[4] as Record<string, unknown> | undefined;
    expect(written).not.toHaveProperty('profilePictureUrl');
    expect(synced.accountMetadata.profilePictureUrl).toBeUndefined();
    expect(profileSyncPending(synced, NOW)).toBe(false);
  });

  it('keeps a still-valid stored picture when the fetch omits it', async () => {
    sources.instagram.fetch.mockResolvedValue({ accountName: 'same', pictureUrl: null, metadata: { username: 'same' } });
    const rec = record({}, { profileSyncedAt: STALE, profilePictureUrl: FRESH_PIC });

    const synced = await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW });

    const written = vi.mocked(updateSocialAccountMetadata).mock.calls[0]?.[4] as Record<string, unknown> | undefined;
    expect(written?.profilePictureUrl).toBe(FRESH_PIC);
    expect(synced.accountMetadata.profilePictureUrl).toBe(FRESH_PIC);
    expect(profileSyncPending(synced, NOW)).toBe(false);
  });

  it('writes a marker when a non-applies row fails a probe outside the credential reasons', async () => {
    const failure = new Error('connection reset');
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(failure);
    const rec = record({ provider: 'hashnode', providerAccountId: 'chan-1' }, { profileSyncedAt: STALE });

    await expect(syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).rejects.toBe(failure);

    const written = vi.mocked(updateSocialAccountMetadata).mock.calls[0]?.[4] as Record<string, unknown>;
    expect(written.profileSyncFailedReason).toBe('Error');
    expect(profileSyncPending({ ...rec, accountMetadata: written }, NOW)).toBe(false);
  });

  it('flags a fresh row whose stored token is undecryptable', async () => {
    const failure = new Error('Invalid authentication tag length: 2');
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(failure);
    await expect(
      syncAccountProfile(supabase, 'u1', record(), { now: () => NOW }),
    ).rejects.toBe(failure);
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('instagram', 'sync', failure);
    expect(sources.instagram.fetch).not.toHaveBeenCalled();
  });

  it('does not probe when the profile fetch runs', async () => {
    sources.instagram.fetch.mockResolvedValue({ accountName: 'new_handle', pictureUrl: null, metadata: {} });
    const rec = record({}, { profileSyncedAt: STALE });
    await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW });
    expect(vi.mocked(getSocialAccountTokens)).not.toHaveBeenCalled();
  });

  it('flags a stale Bluesky row whose token is undecryptable even though the public fetch succeeds', async () => {
    sources.bluesky.fetch.mockResolvedValue({ accountName: 'new_handle', pictureUrl: null, metadata: {} });
    const failure = new Error('Invalid authentication tag length: 2');
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(failure);
    const rec = record({ provider: 'bluesky', providerAccountId: 'did:plc:x' }, { profileSyncedAt: STALE });
    await expect(
      syncAccountProfile(supabase, 'u1', rec, { now: () => NOW }),
    ).rejects.toBe(failure);
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('bluesky', 'sync', failure);
    expect(sources.bluesky.fetch).toHaveBeenCalledWith(supabase, 'u1', rec);
    expect(updateSocialAccountMetadata).toHaveBeenCalledTimes(1);
    expect(updateSocialAccountMetadata).toHaveBeenCalledWith(
      supabase,
      'u1',
      'bluesky',
      'did:plc:x',
      { ...rec.accountMetadata, profileSyncFailedAt: NOW.toISOString(), profileSyncFailedReason: 'token_undecryptable' },
    );
    expect(reportProfileFetched).not.toHaveBeenCalled();
  });

  it('writes the failure marker with the credential reason when the probe fails', async () => {
    const failure = new Error('Invalid authentication tag length: 2');
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(failure);
    const rec = record();
    await expect(syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).rejects.toBe(failure);
    expect(updateSocialAccountMetadata).toHaveBeenCalledTimes(1);
    expect(updateSocialAccountMetadata).toHaveBeenCalledWith(
      supabase,
      'u1',
      'instagram',
      'ig-1',
      { profilePictureUrl: FRESH_PIC, profileSyncedAt: RECENT, profileSyncFailedAt: NOW.toISOString(), profileSyncFailedReason: 'token_undecryptable' },
    );
    expect(reportProfileFetchFailed).toHaveBeenCalledTimes(1);
  });

  it('writes no marker for a transient probe failure, so the next load still fetches an expired picture', async () => {
    const failure = new Error('Failed to get social account: connection reset');
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(failure);
    const rec = record();
    await expect(syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).rejects.toBe(failure);
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('instagram', 'sync', failure);
    expect(updateSocialAccountMetadata).not.toHaveBeenCalled();
    expect(profileNeedsSync({ ...rec, accountMetadata: { ...rec.accountMetadata, profilePictureUrl: EXPIRED_PIC } }, 'profilePictureUrl', NOW)).toBe(true);
  });

  it('writes no marker when the probe fails with a break the cooldown does not hold', async () => {
    const failure = Object.assign(new Error('Email not verified'), { name: 'BlueskyError', code: 'email_not_verified' });
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(failure);
    await expect(syncAccountProfile(supabase, 'u1', record(), { now: () => NOW })).rejects.toBe(failure);
    expect(updateSocialAccountMetadata).not.toHaveBeenCalled();
  });

  it('logs a failed probe marker write and still rethrows the probe error', async () => {
    const failure = new Error('Invalid authentication tag length: 2');
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(failure);
    const markerError = new Error('database down');
    vi.mocked(updateSocialAccountMetadata).mockRejectedValueOnce(markerError);
    await expect(syncAccountProfile(supabase, 'u1', record(), { now: () => NOW })).rejects.toBe(failure);
    expect(logger.error).toHaveBeenCalledWith(
      '[ACCOUNT] Profile sync failure marker write failed',
      markerError,
      { recordId: 'rec-1', provider: 'instagram' },
    );
  });

  it.each([
    ['a fresh row', record()],
    ['a non-applies row (Hashnode)', record({ provider: 'hashnode', providerAccountId: 'chan-1' }, { profileSyncedAt: undefined })],
  ])('reports a broken stored token once across two list calls inside the cooldown for %s', async (_label, rec) => {
    const failure = new Error('Invalid authentication tag length: 2');
    vi.mocked(getSocialAccountTokens).mockRejectedValue(failure);
    await expect(syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).rejects.toBe(failure);
    const written = vi.mocked(updateSocialAccountMetadata).mock.calls[0][4] as Record<string, unknown>;
    const second = { ...rec, accountMetadata: written };
    const later = new Date(NOW.getTime() + 10 * 60_000);
    expect(await syncAccountProfile(supabase, 'u1', second, { now: () => later })).toBe(second);
    expect(getSocialAccountTokens).toHaveBeenCalledTimes(1);
    expect(reportProfileFetchFailed).toHaveBeenCalledTimes(1);
    expect(notifyAccountBreak).toHaveBeenCalledTimes(1);
    expect(updateSocialAccountMetadata).toHaveBeenCalledTimes(1);
    expect(credentialFailureHeld(second, later)).toBe(true);
  });

  it('probes a held credential failure again once the cooldown has passed', async () => {
    const failure = new Error('Invalid authentication tag length: 2');
    vi.mocked(getSocialAccountTokens).mockRejectedValue(failure);
    const rec = record({}, { profileSyncFailedAt: TWO_HOURS_AGO, profileSyncFailedReason: 'token_undecryptable' });
    await expect(syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).rejects.toBe(failure);
    expect(getSocialAccountTokens).toHaveBeenCalledTimes(1);
    expect(reportProfileFetchFailed).toHaveBeenCalledTimes(1);
    expect(updateSocialAccountMetadata).toHaveBeenCalledWith(
      supabase,
      'u1',
      'instagram',
      'ig-1',
      expect.objectContaining({ profileSyncFailedAt: NOW.toISOString(), profileSyncFailedReason: 'token_undecryptable' }),
    );
  });

  it('does not write a marker when the probe of a healthy row succeeds', async () => {
    const rec = record();
    expect(await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).toBe(rec);
    expect(getSocialAccountTokens).toHaveBeenCalledTimes(1);
    expect(updateSocialAccountMetadata).not.toHaveBeenCalled();
    expect(reportProfileFetchFailed).not.toHaveBeenCalled();
  });

  it('flags a stale 3Speak row whose token is undecryptable even though the public fetch succeeds', async () => {
    sources['3speak'].fetch.mockResolvedValue({ accountName: 'alice', pictureUrl: null, metadata: {} });
    const failure = new Error('Invalid authentication tag length: 2');
    vi.mocked(getSocialAccountTokens).mockRejectedValueOnce(failure);
    const rec = record({ provider: '3speak', providerAccountId: 'alice' }, { profileSyncedAt: STALE });
    await expect(
      syncAccountProfile(supabase, 'u1', rec, { now: () => NOW }),
    ).rejects.toBe(failure);
    expect(reportProfileFetchFailed).toHaveBeenCalledWith('3speak', 'sync', failure);
    expect(updateSocialAccountMetadata).toHaveBeenCalledTimes(1);
    expect(updateSocialAccountMetadata).toHaveBeenCalledWith(
      supabase,
      'u1',
      '3speak',
      'alice',
      { ...rec.accountMetadata, profileSyncFailedAt: NOW.toISOString(), profileSyncFailedReason: 'token_undecryptable' },
    );
    expect(reportProfileFetched).not.toHaveBeenCalled();
  });

  it('probes the stored token after a successful Bluesky fetch', async () => {
    sources.bluesky.fetch.mockResolvedValue({ accountName: 'new_handle', pictureUrl: null, metadata: {} });
    const rec = record({ provider: 'bluesky', providerAccountId: 'did:plc:x' }, { profileSyncedAt: STALE });
    await syncAccountProfile(supabase, 'u1', rec, { now: () => NOW });
    expect(vi.mocked(getSocialAccountTokens)).toHaveBeenCalledWith(supabase, 'u1', 'bluesky', 'did:plc:x');
  });
});

describe('profileSyncPending', () => {
  beforeEach(() => {
    for (const key of Object.keys(sources)) delete sources[key];
    sources.instagram = { pictureKey: 'profilePictureUrl', applies: vi.fn(() => true), fetch: vi.fn() };
    sources.hashnode = { pictureKey: 'profilePictureUrl', applies: vi.fn(() => false), fetch: vi.fn() };
  });

  it('is true for a row the sync will refresh or probe', () => {
    expect(profileSyncPending(record({}, { profileSyncedAt: undefined }), NOW)).toBe(true);
    expect(profileSyncPending(record({ provider: 'hashnode' }, { profileSyncedAt: undefined }), NOW)).toBe(true);
    expect(profileSyncPending(record({ provider: 'hashnode' }, { profileSyncedAt: STALE }), NOW)).toBe(true);
  });

  it('is false for a row checked within the max age', () => {
    expect(profileSyncPending(record({}, { profileSyncedAt: RECENT }), NOW)).toBe(false);
    expect(profileSyncPending(record({ provider: 'hashnode' }, { profileSyncedAt: RECENT }), NOW)).toBe(false);
  });

  it('ignores an expired picture on a provider with no profile read', () => {
    expect(
      profileSyncPending(record({ provider: 'hashnode' }, { profileSyncedAt: RECENT, profilePictureUrl: EXPIRED_PIC }), NOW),
    ).toBe(false);
  });

  it('is false for a provider without a profile source', () => {
    expect(profileSyncPending(record({ provider: 'youtube' }, { profileSyncedAt: undefined }), NOW)).toBe(false);
  });

  it('is false once a failed attempt is inside the cooldown', () => {
    expect(
      profileSyncPending(record({}, { profileSyncedAt: undefined, profileSyncFailedAt: TEN_MINUTES_AGO }), NOW),
    ).toBe(false);
    expect(
      profileSyncPending(record({ provider: 'hashnode' }, { profileSyncedAt: undefined, profileSyncFailedAt: TEN_MINUTES_AGO }), NOW),
    ).toBe(false);
  });

  it('is true again after the cooldown expires', () => {
    expect(
      profileSyncPending(record({}, { profileSyncedAt: undefined, profileSyncFailedAt: TWO_HOURS_AGO }), NOW),
    ).toBe(true);
  });

  it('stops reporting pending once a transient fetch failure has written its marker', async () => {
    vi.mocked(updateSocialAccountMetadata).mockReset();
    vi.mocked(updateSocialAccountMetadata).mockResolvedValue(undefined);
    const failure = new Error('provider 500');
    sources.instagram.fetch.mockRejectedValue(failure);
    const rec = record({}, { profileSyncedAt: STALE });

    await expect(syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).rejects.toBe(failure);

    const metadata = vi.mocked(updateSocialAccountMetadata).mock.calls[0]?.[4] as Record<string, unknown>;
    expect(metadata.profileSyncFailedReason).toBe('Error');
    expect(profileSyncPending({ ...rec, accountMetadata: metadata }, NOW)).toBe(false);
  });

  it.each([
    ['a passing failure keeps the unverified email notice', new Error('provider 500'), 'email_not_verified'],
    ['a dead credential replaces it', new Error('Unauthorized'), 'unauthorized'],
  ])('%s', async (_label, failure, reason) => {
    vi.mocked(updateSocialAccountMetadata).mockReset();
    sources.instagram.fetch.mockRejectedValue(failure);
    const rec = record({}, { profileSyncedAt: STALE, profileSyncFailedReason: 'email_not_verified' });

    await expect(syncAccountProfile(supabase, 'u1', rec, { now: () => NOW })).rejects.toBe(failure);

    const metadata = vi.mocked(updateSocialAccountMetadata).mock.calls[0]?.[4] as Record<string, unknown>;
    expect(metadata.profileSyncFailedReason).toBe(reason);
  });
});

describe('recordProfileSyncFailure', () => {
  it('persists a terminal marker for a timed-out sync', async () => {
    vi.mocked(updateSocialAccountMetadata).mockReset();
    vi.mocked(updateSocialAccountMetadata).mockResolvedValue(undefined);
    const rec = record({}, { profileSyncedAt: STALE });

    await recordProfileSyncFailure(supabase, 'u1', rec, new TimeoutError('Operation timed out after 15000ms', 15_000), NOW);

    const metadata = vi.mocked(updateSocialAccountMetadata).mock.calls[0]?.[4] as Record<string, unknown>;
    expect(metadata.profileSyncFailedReason).toBe('TimeoutError');
    expect(metadata.profileSyncFailedAt).toBe(NOW.toISOString());
    expect(profileSyncPending({ ...rec, accountMetadata: metadata }, NOW)).toBe(false);
  });
});

describe('credentialFailureHeld', () => {
  const now = new Date('2030-01-01T12:00:00.000Z');
  const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60 * 1000).toISOString();
  const held = (metadata: Record<string, unknown>) =>
    credentialFailureHeld({ accountMetadata: metadata } as unknown as SocialAccountRecord, now);

  it('holds a dead-credential reason inside the cooldown', () => {
    expect(held({ profileSyncFailedAt: minutesAgo(10), profileSyncFailedReason: 'unauthorized' })).toBe(true);
    expect(held({ profileSyncFailedAt: minutesAgo(10), profileSyncFailedReason: 'token_undecryptable' })).toBe(true);
    expect(held({ profileSyncFailedAt: minutesAgo(10), profileSyncFailedReason: 'TokenDecryptError' })).toBe(true);
    expect(held({ profileSyncFailedAt: minutesAgo(10), profileSyncFailedReason: 'account_suspended' })).toBe(true);
    expect(held({ profileSyncFailedAt: minutesAgo(10), profileSyncFailedReason: 'insufficient_scopes' })).toBe(true);
  });

  it('classifies suspended and scope-broken sync failures as credential failures', () => {
    expect(isCredentialSyncFailure(new Error('The YouTube account of the authenticated user is suspended.'))).toBe(true);
    expect(isCredentialSyncFailure(new Error('Request had insufficient authentication scopes.'))).toBe(true);
  });

  it('does not hold a transient reason, an expired marker, or an unparseable one', () => {
    expect(held({ profileSyncFailedAt: minutesAgo(10), profileSyncFailedReason: 'Error' })).toBe(false);
    expect(held({ profileSyncFailedAt: minutesAgo(10), profileSyncFailedReason: 'email_not_verified' })).toBe(false);
    expect(held({ profileSyncFailedAt: minutesAgo(61), profileSyncFailedReason: 'unauthorized' })).toBe(false);
    expect(held({ profileSyncFailedAt: 'not-a-date', profileSyncFailedReason: 'unauthorized' })).toBe(false);
    expect(held({ profileSyncFailedReason: 'unauthorized' })).toBe(false);
  });
});
