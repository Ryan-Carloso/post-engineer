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

import { ACCOUNT_PROFILE_SYNC_MAX_AGE_MS, syncAccountProfile } from '@/lib/account-profile-sync';
import { updateSocialAccountMetadata, getSocialAccountTokens, type SocialAccountRecord } from '@/lib/social-accounts';
import { encryptTokens } from '@/lib/token-crypto';

const NOW = new Date('2026-11-06T12:00:00.000Z');
const RECENT = new Date(NOW.getTime() - 60_000).toISOString();
const STALE = new Date(NOW.getTime() - ACCOUNT_PROFILE_SYNC_MAX_AGE_MS - 1).toISOString();
const DB_MS = 5;
let providerMs = 250;
const supabase = {} as never;

const delay = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

function makeRecord(index: number, stale: boolean): SocialAccountRecord {
  return {
    id: `rec-${index}`,
    userId: 'u1',
    provider: 'instagram',
    providerAccountId: `ig-${index}`,
    accountName: `old_${index}`,
    accountMetadata: { profilePictureUrl: 'https://x.test/p.jpg', profileSyncedAt: stale ? STALE : RECENT },
    tokenExpiresAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastUsedAt: null,
    needsReconnect: false,
  };
}

async function runHandlerComposition(records: SocialAccountRecord[], preloadTokens = true): Promise<SocialAccountRecord[]> {
  await delay(DB_MS);
  const tokensById = preloadTokens
    ? new Map(records.map((record) => [record.id, encryptTokens({ access_token: 'batched' })]))
    : new Map<string, string>();
  return Promise.all(records.map((record) => syncAccountProfile(supabase, 'u1', record, { now: () => NOW, tokensById })));
}

const cloneRecords = (records: SocialAccountRecord[]): SocialAccountRecord[] =>
  records.map((r) => ({ ...r, accountMetadata: { ...r.accountMetadata } }));

async function medianMs(fn: () => Promise<unknown>, runs = 7): Promise<number> {
  const samples: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return samples[Math.floor(samples.length / 2)];
}

describe('bench: account list composition (GET /api/account core)', () => {
  beforeEach(() => {
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    for (const key of Object.keys(sources)) delete sources[key];
    sources.instagram = {
      pictureKey: 'profilePictureUrl',
      applies: vi.fn(() => true),
      fetch: vi.fn(async (_supabase: unknown, _userId: string, _record: unknown, preloadedAccessToken?: string) => {
        if (preloadedAccessToken === undefined) {
          await vi.mocked(getSocialAccountTokens)(supabase, 'u1', 'instagram', 'ig-0');
        }
        await delay(providerMs);
        return { accountName: 'new_handle', pictureUrl: 'https://x.test/new.jpg', metadata: { profilePictureUrl: 'https://x.test/new.jpg' } };
      }),
    };
    vi.mocked(updateSocialAccountMetadata).mockReset();
    vi.mocked(updateSocialAccountMetadata).mockImplementation(async () => { await delay(DB_MS); });
    vi.mocked(getSocialAccountTokens).mockReset();
    vi.mocked(getSocialAccountTokens).mockImplementation(async () => {
      await delay(DB_MS);
      return { tokens: { access_token: 'x' }, account: makeRecord(0, false) } as never;
    });
  });

  it('measures fresh, stale, and mixed account lists', async () => {
    const fresh = Array.from({ length: 8 }, (_, i) => makeRecord(i, false));
    const stale = Array.from({ length: 8 }, (_, i) => makeRecord(i, true));
    const mixed = [makeRecord(0, true), ...Array.from({ length: 7 }, (_, i) => makeRecord(i + 1, false))];

    const freshMs = await medianMs(() => runHandlerComposition(fresh.map((r) => ({ ...r, accountMetadata: { ...r.accountMetadata } }))));
    const staleMs = await medianMs(() => runHandlerComposition(stale.map((r) => ({ ...r, accountMetadata: { ...r.accountMetadata } }))));
    const mixedMs = await medianMs(() => runHandlerComposition(mixed.map((r) => ({ ...r, accountMetadata: { ...r.accountMetadata } }))));

    const staleResult = await runHandlerComposition(stale.map((r) => ({ ...r, accountMetadata: { ...r.accountMetadata } })));
    expect(staleResult.every((r) => r.accountName === 'new_handle')).toBe(true);
    const freshResult = await runHandlerComposition(fresh);
    expect(freshResult).toEqual(fresh);

    console.log(`[bench] accounts=8 fresh median=${freshMs.toFixed(1)}ms stale median=${staleMs.toFixed(1)}ms mixed(1 stale) median=${mixedMs.toFixed(1)}ms db=${DB_MS}ms provider=${providerMs}ms`);
  }, 180_000);

  it('reuses one batched token read instead of a per-account credential read', async () => {
    const stale = Array.from({ length: 8 }, (_, i) => makeRecord(i, true));

    vi.clearAllMocks();
    await runHandlerComposition(cloneRecords(stale), true);
    expect(sources.instagram.fetch).toHaveBeenCalledTimes(8);
    expect(sources.instagram.fetch).toHaveBeenCalledWith(supabase, 'u1', expect.anything(), 'batched');
    expect(getSocialAccountTokens).not.toHaveBeenCalled();

    vi.clearAllMocks();
    await runHandlerComposition(cloneRecords(stale), false);
    expect(getSocialAccountTokens).toHaveBeenCalledTimes(8);
    expect(sources.instagram.fetch).toHaveBeenCalledWith(supabase, 'u1', expect.anything());
    expect(sources.instagram.fetch).toHaveBeenCalledTimes(8);
  }, 60_000);

  it('skips both the provider and the credential read for a fresh profile', async () => {
    const fresh = Array.from({ length: 8 }, (_, i) => makeRecord(i, false));

    vi.clearAllMocks();
    await runHandlerComposition(cloneRecords(fresh), true);

    expect(sources.instagram.fetch).not.toHaveBeenCalled();
    expect(getSocialAccountTokens).not.toHaveBeenCalled();
    expect(updateSocialAccountMetadata).not.toHaveBeenCalled();
  }, 60_000);

  it('measures the ceiling without provider latency by account count', async () => {
    const sizes = [1, 8, 32];
    let ceilingAtOne = 0;
    for (const size of sizes) {
      providerMs = 250;
      const stale = Array.from({ length: size }, (_, i) => makeRecord(i, true));
      const beforeMs = await medianMs(() => runHandlerComposition(cloneRecords(stale), false), 3);
      const afterMs = await medianMs(() => runHandlerComposition(cloneRecords(stale), true), 3);
      providerMs = 0;
      const ceilingMs = await medianMs(() => runHandlerComposition(cloneRecords(stale), true), 3);
      console.log(`[bench-ceiling] accounts=${size} provider=250 before=${beforeMs.toFixed(1)}ms after=${afterMs.toFixed(1)}ms speedup=${(beforeMs / afterMs).toFixed(2)}x ceilingNoProvider=${ceilingMs.toFixed(1)}ms ceilingSpeedup=${(beforeMs / ceilingMs).toFixed(1)}x`);
      expect(beforeMs).toBeGreaterThanOrEqual(250);
      expect(afterMs).toBeGreaterThanOrEqual(250);
      if (size === 1) {
        ceilingAtOne = ceilingMs;
      } else {
        expect(ceilingMs).toBeLessThan(ceilingAtOne + DB_MS * 20);
      }
    }
    providerMs = 250;
  }, 60_000);

  it('keeps the response off the provider latency while the background sync runs', async () => {
    for (const provider of [250, 1750]) {
      providerMs = provider;
      const stale = Array.from({ length: 8 }, (_, i) => makeRecord(i, true));
      let background: Promise<SocialAccountRecord[]> | undefined;
      vi.clearAllMocks();
      const responseMs = await medianMs(async () => {
        await delay(DB_MS);
        background = runHandlerComposition(cloneRecords(stale), true);
        void background.catch(() => undefined);
      }, 3);
      const synced = await background;
      expect(synced).toHaveLength(8);
      expect(synced?.every((r) => r.accountName === 'new_handle')).toBe(true);
      expect(responseMs).toBeLessThan(provider / 2);
      expect(getSocialAccountTokens).not.toHaveBeenCalled();
      console.log(`[bench-swr] provider=${provider}ms response median=${responseMs.toFixed(1)}ms backgroundStillSyncs=${String(synced?.length)}`);
    }
    providerMs = 250;
  }, 60_000);

  it('finds the crossing point across provider latencies at 8 accounts', async () => {
    providerMs = 0;
    const stale = Array.from({ length: 8 }, (_, i) => makeRecord(i, true));
    const ceilingMs = await medianMs(() => runHandlerComposition(cloneRecords(stale), true), 3);
    for (const provider of [0, 50, 250, 1000, 1750]) {
      providerMs = provider;
      const beforeMs = await medianMs(() => runHandlerComposition(cloneRecords(stale), false), 2);
      const afterMs = await medianMs(() => runHandlerComposition(cloneRecords(stale), true), 2);
      console.log(`[bench-crossing] provider=${provider}ms before=${beforeMs.toFixed(1)}ms after=${afterMs.toFixed(1)}ms speedup=${(beforeMs / afterMs).toFixed(2)}x ceilingFloor=${ceilingMs.toFixed(1)}ms ceilingSpeedup=${(beforeMs / ceilingMs).toFixed(1)}x`);
      if (provider <= 250) {
        expect(afterMs).toBeLessThanOrEqual(beforeMs + DB_MS * 2);
      }
    }
    providerMs = 250;
  }, 180_000);
});
