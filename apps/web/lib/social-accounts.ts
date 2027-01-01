import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import { encryptTokens, decryptTokens, type AccountTokenEncryptionContext } from '@/lib/token-crypto';
import { AccountNotFoundError } from '@/lib/errors';
import type { AccountProvider } from '@/lib/providers/registry';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { cancelTokenAlarm, hasRefreshableToken, syncTokenAlarm } from '@/lib/dispatch/token-alarm';
import { isUuid } from '@/lib/schedule-slot-id';

export type { AccountProvider };

export interface SocialTokenPayload {
  access_token: string;
  refresh_token?: string;
  token_type?: string;
  expiry_date?: number;
  [key: string]: unknown;
}

export interface SocialAccountRecord {
  id: string;
  userId: string;
  provider: AccountProvider;
  providerAccountId: string;
  accountName: string | null;
  accountMetadata: Record<string, unknown>;
  tokenExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  needsReconnect: boolean;
  pinterestBoard?: { id: string; name: string };
}

export const SOCIAL_ACCOUNT_PUBLIC_COLUMNS =
  'id, user_id, provider, provider_account_id, account_name, account_metadata, token_expires_at, created_at, updated_at, last_used_at, needs_reconnect, pinterest_board_id, pinterest_board_name';

interface SocialAccountPublicRow {
  id: string;
  user_id: string;
  provider: AccountProvider;
  provider_account_id: string;
  account_name: string | null;
  account_metadata: unknown;
  token_expires_at: string | null;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
  needs_reconnect: boolean | null;
  pinterest_board_id?: string | null;
  pinterest_board_name?: string | null;
}

export interface UpsertSocialAccountParams {
  userId: string;
  provider: AccountProvider;
  providerAccountId: string;
  accountName?: string | null;
  accountMetadata?: Record<string, unknown>;
  tokens: SocialTokenPayload;
  tokenExpiresAt?: Date | null;
}

function pinterestBoardOf(row: SocialAccountPublicRow): SocialAccountRecord['pinterestBoard'] {
  const { pinterest_board_id: id, pinterest_board_name: name } = row;
  if (typeof id !== 'string' || id === '') return undefined;
  return { id, name: typeof name === 'string' && name !== '' ? name : id };
}

function rowToRecord(row: SocialAccountPublicRow): SocialAccountRecord {
  return {
    id: row.id,
    userId: row.user_id,
    provider: row.provider,
    providerAccountId: row.provider_account_id,
    accountName: row.account_name,
    accountMetadata: asRecord(row.account_metadata),
    tokenExpiresAt: row.token_expires_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at,
    needsReconnect: row.needs_reconnect === true,
    pinterestBoard: pinterestBoardOf(row),
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

export function isPlaceholderProviderAccountId(id: string): boolean {
  const normalized = id.trim().toLowerCase();
  return normalized === '' || normalized === 'unknown';
}

function serviceSocial(): SupabaseClient<Database> {
  return createSupabaseServiceClient();
}

function accountTokenContext(
  userId: string,
  provider: AccountProvider,
  providerAccountId: string,
): AccountTokenEncryptionContext {
  return { purpose: 'social-account-tokens', userId, provider, accountId: providerAccountId };
}

async function ownedAccountId(
  supabase: SupabaseClient<Database>,
  userId: string,
  provider: AccountProvider,
  providerAccountId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('social_accounts')
    .select('id')
    .eq('user_id', userId)
    .eq('provider', provider)
    .eq('provider_account_id', providerAccountId)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to get social account: ${error.message}`);
  }
  if (typeof data?.id !== 'string') return null;
  return data.id;
}

export async function upsertSocialAccount(
  _supabase: SupabaseClient<Database>,
  params: UpsertSocialAccountParams,
): Promise<SocialAccountRecord> {
  if (isPlaceholderProviderAccountId(params.providerAccountId)) {
    throw new Error(
      `Refusing to save a ${params.provider} account without a real provider account id.`,
    );
  }
  const encrypted = encryptTokens(params.tokens, accountTokenContext(params.userId, params.provider, params.providerAccountId));

  const expiresAt = params.tokenExpiresAt
    ? params.tokenExpiresAt.toISOString()
    : null;

  const payload = {
    user_id: params.userId,
    provider: params.provider,
    provider_account_id: params.providerAccountId,
    account_name: params.accountName ?? null,
    account_metadata: params.accountMetadata ?? {},
    encrypted_tokens: encrypted,
    token_expires_at: expiresAt,
    updated_at: new Date().toISOString(),
    last_used_at: new Date().toISOString(),
    needs_reconnect: false,
  };

  const { data, error } = await serviceSocial()
    .from('social_accounts')
    .upsert(payload, { onConflict: 'user_id,provider,provider_account_id' })
    .select(SOCIAL_ACCOUNT_PUBLIC_COLUMNS)
    .single();

  if (error) {
    throw new Error(`Failed to upsert social account: ${error.message}`);
  }

  const record = rowToRecord(asPublicRow(data));
  if (hasRefreshableToken(record.provider)) await syncTokenAlarm(record.id, record.tokenExpiresAt, record.provider);
  return record;
}

export async function listSocialAccounts(
  supabase: SupabaseClient<Database>,
  userId: string,
  provider?: AccountProvider,
  signal?: AbortSignal,
): Promise<SocialAccountRecord[]> {
  let query = supabase
    .from('social_accounts')
    .select(SOCIAL_ACCOUNT_PUBLIC_COLUMNS)
    .eq('user_id', userId);

  if (provider) {
    query = query.eq('provider', provider);
  }

  const ordered = query.order('last_used_at', { ascending: false });
  const { data, error } = await (signal ? ordered.abortSignal(signal) : ordered);

  if (error) {
    throw new Error(`Failed to list social accounts: ${error.message}`);
  }

  return (data ?? []).map((row) => rowToRecord(asPublicRow(row)));
}

const TOKEN_BATCH_SIZE = 200;

export async function getEncryptedTokensByIds(
  supabase: SupabaseClient<Database>,
  userId: string,
  accountIds: readonly string[],
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const ids = [...new Set(accountIds)];
  const tokensById = new Map<string, string>();
  for (let start = 0; start < ids.length; start += TOKEN_BATCH_SIZE) {
    const batch = ids.slice(start, start + TOKEN_BATCH_SIZE);
    const query = supabase
      .from('social_accounts')
      .select('id, encrypted_tokens')
      .eq('user_id', userId)
      .in('id', batch);
    const { data, error } = await (signal ? query.abortSignal(signal) : query);

    if (error) {
      throw new Error(`Failed to list social account tokens: ${error.message}`);
    }

    for (const row of data ?? []) {
      const id = (row as { id?: unknown }).id;
      if (typeof id !== 'string') continue;
      tokensById.set(id, encryptedTokensFrom(row));
    }
  }
  return tokensById;
}

export async function getSocialAccountTokens(
  supabase: SupabaseClient<Database>,
  userId: string,
  provider: AccountProvider,
  providerAccountId: string,
): Promise<{ tokens: SocialTokenPayload; account: SocialAccountRecord }> {
  const { data, error } = await supabase
    .from('social_accounts')
    .select(SOCIAL_ACCOUNT_PUBLIC_COLUMNS)
    .eq('user_id', userId)
    .eq('provider', provider)
    .eq('provider_account_id', providerAccountId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to get social account: ${error.message}`);
  }

  if (!data) {
    throw new AccountNotFoundError(
      `Social account not found for ${provider}/${providerAccountId}`,
    );
  }

  const account = rowToRecord(asPublicRow(data));

  const { data: secret, error: secretError } = await createSupabaseServiceClient()
    .from('social_accounts')
    .select('encrypted_tokens')
    .eq('id', account.id)
    .eq('user_id', userId)
    .maybeSingle();

  if (secretError) {
    throw new Error(`Failed to get social account: ${secretError.message}`);
  }

  if (!secret) {
    throw new AccountNotFoundError(
      `Social account not found for ${provider}/${providerAccountId}`,
    );
  }

  return {
    tokens: decryptTokens(
      encryptedTokensFrom(secret),
      accountTokenContext(account.userId, account.provider, account.providerAccountId),
    ),
    account,
  };
}

export async function findProviderAccountIdByRowId(
  supabase: SupabaseClient<Database>,
  userId: string,
  provider: AccountProvider,
  rowId: string,
): Promise<string | null> {
  if (!isUuid(rowId)) return null;

  const { data, error } = await supabase
    .from('social_accounts')
    .select('provider_account_id')
    .eq('id', rowId)
    .eq('user_id', userId)
    .eq('provider', provider)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to get social account: ${error.message}`);
  }

  if (!data) return null;
  const providerAccountId = (data as { provider_account_id: unknown }).provider_account_id;
  return typeof providerAccountId === 'string' && providerAccountId !== '' ? providerAccountId : null;
}

export async function touchSocialAccount(
  supabase: SupabaseClient<Database>,
  userId: string,
  provider: AccountProvider,
  providerAccountId: string,
): Promise<void> {
  const accountId = await ownedAccountId(supabase, userId, provider, providerAccountId);
  if (accountId === null) return;
  const { error } = await serviceSocial()
    .from('social_accounts')
    .update({ last_used_at: new Date().toISOString() })
    .eq('id', accountId)
    .eq('user_id', userId);

  if (error) {
    throw new Error(`Failed to touch social account: ${error.message}`);
  }
}

export async function updateSocialAccountTokens(
  supabase: SupabaseClient<Database>,
  userId: string,
  provider: AccountProvider,
  providerAccountId: string,
  tokens: SocialTokenPayload,
): Promise<void> {
  const accountId = await ownedAccountId(supabase, userId, provider, providerAccountId);
  if (accountId === null) {
    throw new AccountNotFoundError(
      `Social account not found for ${provider}/${providerAccountId}`,
    );
  }
  const encrypted = encryptTokens(tokens, accountTokenContext(userId, provider, providerAccountId));
  const expiresAt = tokens.expiry_date
    ? new Date(tokens.expiry_date).toISOString()
    : null;

  const { error } = await serviceSocial()
    .from('social_accounts')
    .update({
      encrypted_tokens: encrypted,
      token_expires_at: expiresAt,
      updated_at: new Date().toISOString(),
      needs_reconnect: false,
    })
    .eq('id', accountId)
    .eq('user_id', userId);

  if (error) {
    throw new Error(`Failed to update social account tokens: ${error.message}`);
  }
}

export async function updateSocialAccountMetadata(
  supabase: SupabaseClient<Database>,
  userId: string,
  provider: AccountProvider,
  providerAccountId: string,
  accountMetadata: Record<string, unknown>,
  accountName?: string,
): Promise<void> {
  const accountId = await ownedAccountId(supabase, userId, provider, providerAccountId);
  if (accountId === null) {
    throw new AccountNotFoundError(
      `Social account not found for ${provider}/${providerAccountId}`,
    );
  }
  const { error } = await serviceSocial()
    .from('social_accounts')
    .update({
      account_metadata: accountMetadata,
      ...(accountName === undefined ? {} : { account_name: accountName }),
      updated_at: new Date().toISOString(),
    })
    .eq('id', accountId)
    .eq('user_id', userId);

  if (error) {
    throw new Error(`Failed to update social account metadata: ${error.message}`);
  }
}

export async function deleteSocialAccount(
  supabase: SupabaseClient<Database>,
  userId: string,
  provider: AccountProvider,
  providerAccountId: string,
): Promise<void> {
  const accountId = await ownedAccountId(supabase, userId, provider, providerAccountId);
  if (accountId === null) return;
  const { error } = await serviceSocial()
    .from('social_accounts')
    .delete()
    .eq('id', accountId)
    .eq('user_id', userId);

  if (error) {
    throw new Error(`Failed to delete social account: ${error.message}`);
  }
  if (hasRefreshableToken(provider)) await cancelTokenAlarm(accountId);
}

function asPublicRow(data: unknown): SocialAccountPublicRow {
  if (typeof data !== 'object' || data === null) {
    throw new Error('Invalid social account row');
  }
  return data as SocialAccountPublicRow;
}

function encryptedTokensFrom(data: unknown): string {
  if (typeof data !== 'object' || data === null || !('encrypted_tokens' in data)) {
    throw new Error('Invalid social account row');
  }
  const value = (data as { encrypted_tokens: unknown }).encrypted_tokens;
  if (typeof value !== 'string') {
    throw new Error('Invalid social account row');
  }
  return value;
}