import type { SupabaseClient } from '@supabase/supabase-js';
import { updateSocialAccountMetadata, getSocialAccountTokens, type SocialAccountRecord } from './social-accounts';
import { decryptTokens } from './token-crypto';
import { PROFILE_SOURCES, type FetchedProfile, type ProfileSource } from './account-profile-sources';
import { pictureUrlExpiresAt } from './account-display-diagnostics';
import { classifyAccountBreak, isEmailNotVerified } from './account-break';
import { reportProfileFetched, reportProfileFetchFailed } from './account-profile-telemetry';
import { logger } from './logger';
import { notifyAccountBreak } from './owner-alert-mail';

export const ACCOUNT_PROFILE_SYNC_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const ACCOUNT_PROFILE_SYNC_FAILURE_COOLDOWN_MS = 60 * 60 * 1000;
const YOUTUBE_FORCED_SYNC_MIN_AGE_MS = 5 * 60 * 1000;

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'Error';
}

function reportOwnerAccountBreak(record: SocialAccountRecord, error: unknown): void {
  if (classifyAccountBreak(error) === null) return;
  const pending = notifyAccountBreak({
    userId: record.userId,
    provider: record.provider,
    accountId: record.providerAccountId,
    socialAccountId: record.id,
    accountName: record.accountName,
    error,
  });
  if (pending && typeof pending.catch === 'function') {
    void pending.catch((notifyError: unknown) => {
      logger.error('[ACCOUNT] Owner alert failed', new Error(errorName(notifyError)));
    });
  }
}

export interface AccountProfileSyncOptions {
  now?: () => Date;
  force?: boolean;
  signal?: AbortSignal;
  tokensById?: ReadonlyMap<string, string>;
}

function preloadedAccessToken(
  encrypted: string | undefined,
  userId: string,
  record: SocialAccountRecord,
): string | undefined {
  if (encrypted === undefined) return undefined;
  try {
    const token = decryptTokens(encrypted, {
      purpose: 'social-account-tokens',
      userId,
      provider: record.provider,
      accountId: record.providerAccountId,
    }).access_token;
    return typeof token === 'string' && token !== '' ? token : undefined;
  } catch {
    return undefined;
  }
}

function failureCooldownActive(record: SocialAccountRecord, now: Date): boolean {
  const failedAt = record.accountMetadata.profileSyncFailedAt;
  if (typeof failedAt !== 'string') return false;
  const failedAtMs = Date.parse(failedAt);
  return Number.isFinite(failedAtMs) && now.getTime() - failedAtMs < ACCOUNT_PROFILE_SYNC_FAILURE_COOLDOWN_MS;
}

const CREDENTIAL_FAILURE_REASONS: ReadonlySet<string> = new Set([
  'unauthorized',
  'token_undecryptable',
  'TokenDecryptError',
  'account_suspended',
  'insufficient_scopes',
  'invalid_site_url',
]);

export function isCredentialSyncFailure(error: unknown): boolean {
  const reason = classifyAccountBreak(error);
  return reason !== null && CREDENTIAL_FAILURE_REASONS.has(reason);
}

export function credentialFailureHeld(record: SocialAccountRecord, now: Date): boolean {
  const reason = record.accountMetadata.profileSyncFailedReason;
  return failureCooldownActive(record, now) && typeof reason === 'string' && CREDENTIAL_FAILURE_REASONS.has(reason);
}

export function profileNeedsSync(record: SocialAccountRecord, pictureKey: string | null, now: Date): boolean {
  if (failureCooldownActive(record, now)) return false;
  const syncedAt = record.accountMetadata.profileSyncedAt;
  if (typeof syncedAt !== 'string') return true;
  const syncedAtMs = Date.parse(syncedAt);
  if (!Number.isFinite(syncedAtMs)) return true;
  if (now.getTime() - syncedAtMs > ACCOUNT_PROFILE_SYNC_MAX_AGE_MS) return true;
  if (pictureKey === null) return false;
  const picture = record.accountMetadata[pictureKey];
  if (typeof picture !== 'string') return false;
  const expiresAtMs = pictureUrlExpiresAt(picture);
  if (expiresAtMs === null || expiresAtMs >= now.getTime()) return false;
  return syncedAtMs <= expiresAtMs;
}

export function profileSyncPending(record: SocialAccountRecord, now: Date): boolean {
  const source = PROFILE_SOURCES[record.provider];
  if (source === undefined) return false;
  return profileNeedsSync(record, source.applies(record) ? source.pictureKey : null, now);
}

export function forcedSyncHeld(record: SocialAccountRecord, now: Date): boolean {
  if (record.provider !== 'youtube') return false;
  const { profileSyncedAt, profileSyncFailedAt } = record.accountMetadata;
  return [profileSyncedAt, profileSyncFailedAt].some((at) => {
    const age = typeof at === 'string' ? now.getTime() - Date.parse(at) : Number.NaN;
    return age >= 0 && age < YOUTUBE_FORCED_SYNC_MIN_AGE_MS;
  });
}

function pictureIsDead(record: SocialAccountRecord, pictureKey: string, now: Date): boolean {
  const picture = record.accountMetadata[pictureKey];
  if (typeof picture !== 'string') return false;
  const expiresAtMs = pictureUrlExpiresAt(picture);
  return expiresAtMs !== null && expiresAtMs < now.getTime();
}

function verifiedMetadata(stored: Record<string, unknown>, now: Date): Record<string, unknown> {
  const metadata: Record<string, unknown> = { ...stored, profileSyncedAt: now.toISOString() };
  delete metadata.profileSyncFailedAt;
  if (!isEmailNotVerified(stored)) delete metadata.profileSyncFailedReason;
  return metadata;
}

export function mergeProfileMetadata(
  stored: Record<string, unknown>,
  fetched: FetchedProfile,
  now: Date,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...stored };
  for (const [key, value] of Object.entries(fetched.metadata)) {
    if (value !== null && value !== undefined) merged[key] = value;
  }
  return verifiedMetadata(merged, now);
}

async function writeFailureMarker(
  supabase: SupabaseClient,
  userId: string,
  record: SocialAccountRecord,
  error: unknown,
  now: Date,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return;
  const unclassified = isEmailNotVerified(record.accountMetadata) ? 'email_not_verified' : errorName(error);
  const metadata = {
    ...record.accountMetadata,
    profileSyncFailedAt: now.toISOString(),
    profileSyncFailedReason: classifyAccountBreak(error) ?? unclassified,
  };
  try {
    await updateSocialAccountMetadata(supabase, userId, record.provider, record.providerAccountId, metadata);
  } catch (markerError) {
    logger.error('[ACCOUNT] Profile sync failure marker write failed', markerError, {
      recordId: record.id,
      provider: record.provider,
    });
  }
}

export async function recordProfileSyncFailure(
  supabase: SupabaseClient,
  userId: string,
  record: SocialAccountRecord,
  error: unknown,
  now: Date = new Date(),
): Promise<void> {
  await writeFailureMarker(supabase, userId, record, error, now);
}

interface CredentialProbeOptions {
  signal?: AbortSignal;
  encryptedTokens?: string;
}

async function probeStoredCredential(
  supabase: SupabaseClient,
  userId: string,
  record: SocialAccountRecord,
  options: CredentialProbeOptions = {},
): Promise<void> {
  try {
    if (options.encryptedTokens === undefined) {
      await getSocialAccountTokens(supabase, userId, record.provider, record.providerAccountId);
    } else {
      decryptTokens(options.encryptedTokens, {
        purpose: 'social-account-tokens',
        userId,
        provider: record.provider,
        accountId: record.providerAccountId,
      });
    }
  } catch (error) {
    reportProfileFetchFailed(record.provider, 'sync', error);
    reportOwnerAccountBreak(record, error);
    throw error;
  }
}

async function verifyStoredCredential(
  supabase: SupabaseClient,
  userId: string,
  record: SocialAccountRecord,
  now: Date,
  options: AccountProfileSyncOptions,
): Promise<SocialAccountRecord> {
  try {
    await probeStoredCredential(supabase, userId, record, {
      signal: options.signal,
      encryptedTokens: options.tokensById?.get(record.id),
    });
    if (options.signal?.aborted) return record;
    const accountMetadata = verifiedMetadata(record.accountMetadata, now);
    await updateSocialAccountMetadata(
      supabase,
      userId,
      record.provider,
      record.providerAccountId,
      accountMetadata,
    );
    return { ...record, accountMetadata };
  } catch (error) {
    await writeFailureMarker(supabase, userId, record, error, now, options.signal);
    throw error;
  }
}

async function probeWithoutFetch(
  supabase: SupabaseClient,
  userId: string,
  record: SocialAccountRecord,
  now: Date,
  options: AccountProfileSyncOptions,
): Promise<void> {
  try {
    await probeStoredCredential(supabase, userId, record, {
      signal: options.signal,
      encryptedTokens: options.tokensById?.get(record.id),
    });
  } catch (error) {
    if (isCredentialSyncFailure(error)) {
      await writeFailureMarker(supabase, userId, record, error, now, options.signal);
    }
    throw error;
  }
}

async function fetchProfile(
  supabase: SupabaseClient,
  userId: string,
  record: SocialAccountRecord,
  now: Date,
  options: AccountProfileSyncOptions,
  source: ProfileSource,
): Promise<FetchedProfile> {
  try {
    const preloaded = preloadedAccessToken(options.tokensById?.get(record.id), userId, record);
    return preloaded === undefined
      ? await source.fetch(supabase, userId, record)
      : await source.fetch(supabase, userId, record, preloaded);
  } catch (error) {
    reportProfileFetchFailed(record.provider, 'sync', error);
    reportOwnerAccountBreak(record, error);
    await writeFailureMarker(supabase, userId, record, error, now, options.signal);
    throw error;
  }
}

async function writeSyncedProfile(
  supabase: SupabaseClient,
  userId: string,
  record: SocialAccountRecord,
  now: Date,
  options: AccountProfileSyncOptions,
  source: ProfileSource,
  fetched: FetchedProfile,
): Promise<SocialAccountRecord> {
  try {
    if (record.provider === 'bluesky' || record.provider === '3speak') {
      await probeStoredCredential(supabase, userId, record, {
        signal: options.signal,
        encryptedTokens: options.tokensById?.get(record.id),
      });
    }

    const previousPicture = record.accountMetadata[source.pictureKey];
    reportProfileFetched(record.provider, 'sync', fetched, {
      accountName: record.accountName,
      pictureUrl: typeof previousPicture === 'string' ? previousPicture : null,
    });

    const metadata = mergeProfileMetadata(record.accountMetadata, fetched, now);
    const fetchOmittedPicture = fetched.pictureUrl === null || fetched.pictureUrl === undefined;
    if (
      fetchOmittedPicture
      && metadata[source.pictureKey] === record.accountMetadata[source.pictureKey]
      && pictureIsDead(record, source.pictureKey, now)
    ) {
      delete metadata[source.pictureKey];
    }
    const accountName = fetched.accountName ?? record.accountName;
    if (options.signal?.aborted) return record;
    await updateSocialAccountMetadata(
      supabase,
      userId,
      record.provider,
      record.providerAccountId,
      metadata,
      fetched.accountName ?? undefined,
    );

    logger.info('[ACCOUNT] Profile synced', {
      recordId: record.id,
      provider: record.provider,
      nameChanged: accountName !== record.accountName,
    });

    return { ...record, accountName, accountMetadata: metadata };
  } catch (error) {
    await writeFailureMarker(supabase, userId, record, error, now, options.signal);
    throw error;
  }
}

export async function syncAccountProfile(
  supabase: SupabaseClient,
  userId: string,
  record: SocialAccountRecord,
  options: AccountProfileSyncOptions = {},
): Promise<SocialAccountRecord> {
  const source = PROFILE_SOURCES[record.provider];
  if (source === undefined) {
    return record;
  }
  const now = (options.now ?? (() => new Date()))();
  if (credentialFailureHeld(record, now)) {
    return record;
  }
  const applies = source.applies(record);
  const force = options.force === true;
  const held = force && forcedSyncHeld(record, now);
  const due = !held && (force || profileNeedsSync(record, applies ? source.pictureKey : null, now));
  if (!applies) {
    return due ? verifyStoredCredential(supabase, userId, record, now, options) : record;
  }
  if (!due) {
    await probeWithoutFetch(supabase, userId, record, now, options);
    return record;
  }
  const fetched = await fetchProfile(supabase, userId, record, now, options, source);
  return writeSyncedProfile(supabase, userId, record, now, options, source, fetched);
}
