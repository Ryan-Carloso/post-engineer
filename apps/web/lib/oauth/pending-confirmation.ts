import 'server-only';

import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import { decryptJson, encryptJson, type TokenEncryptionContext } from '@/lib/token-crypto';
import { hashOAuthState } from '@/lib/oauth-connect';
import { clearOAuthFlowCookies } from '@/lib/oauth-utils';
import type { SocialTokenPayload } from '@/lib/social-accounts';
import { PROVIDER_CONNECT_REQUIREMENT } from '@/lib/contracts/providers';

const PENDING_CONFIRMATION_TTL_SECONDS = 10 * 60;

const PENDING_CONFIRMATION_NONCE = 'oauth-pending-confirmation';
const PENDING_CONFIRMATION_KIND = 'oauth-pending-confirmation';

export type PendingConfirmationStateRow = Database['public']['Tables']['oauth_states']['Row'];

export interface PendingConfirmationAccount {
  providerAccountId: string;
  accountName: string | null;
  accountMetadata: Record<string, unknown>;
  tokens: SocialTokenPayload;
  tokenExpiresAt: Date | null;
}

export interface ClaimedPendingConfirmation {
  row: PendingConfirmationStateRow;
  provider: string;
  accounts: PendingConfirmationAccount[];
}

export function createPendingConfirmationState(): { state: string; nonce: string } {
  return {
    state: crypto.randomBytes(32).toString('base64url'),
    nonce: crypto.randomBytes(16).toString('hex'),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function serializeAccount(account: PendingConfirmationAccount): Record<string, unknown> {
  return {
    providerAccountId: account.providerAccountId,
    accountName: account.accountName,
    accountMetadata: account.accountMetadata,
    tokens: account.tokens,
    tokenExpiresAt: account.tokenExpiresAt === null ? null : account.tokenExpiresAt.toISOString(),
  };
}

function parseAccount(value: unknown): PendingConfirmationAccount | null {
  if (!isRecord(value)) return null;
  const providerAccountId = nonEmptyString(value.providerAccountId);
  if (providerAccountId === null) return null;
  if (value.accountName !== null && typeof value.accountName !== 'string') return null;
  if (!isRecord(value.accountMetadata)) return null;
  if (!isRecord(value.tokens)) return null;
  const accessToken = nonEmptyString(value.tokens.access_token);
  if (accessToken === null) return null;
  let tokenExpiresAt: Date | null = null;
  if (value.tokenExpiresAt !== null) {
    if (typeof value.tokenExpiresAt !== 'string') return null;
    const revived = new Date(value.tokenExpiresAt);
    if (Number.isNaN(revived.getTime())) return null;
    tokenExpiresAt = revived;
  }
  return {
    providerAccountId,
    accountName: value.accountName,
    accountMetadata: value.accountMetadata,
    tokens: value.tokens as SocialTokenPayload,
    tokenExpiresAt,
  };
}

function parsePendingBlob(
  ciphertext: unknown,
  rowProvider: string,
  context: TokenEncryptionContext,
): { provider: string; accounts: PendingConfirmationAccount[] } | null {
  if (typeof ciphertext !== 'string' || ciphertext === '') return null;
  let blob: Record<string, unknown>;
  try {
    blob = decryptJson(ciphertext, context);
  } catch {
    return null;
  }
  if (blob.kind !== PENDING_CONFIRMATION_KIND) return null;
  const provider = nonEmptyString(blob.provider);
  if (provider === null || provider !== rowProvider) return null;
  if (!Array.isArray(blob.accounts) || blob.accounts.length === 0) return null;
  const accounts: PendingConfirmationAccount[] = [];
  for (const entry of blob.accounts) {
    const account = parseAccount(entry);
    if (account === null) return null;
    accounts.push(account);
  }
  return { provider, accounts };
}

export async function storePendingConfirmation(
  supabase: SupabaseClient<Database>,
  input: {
    userId: string;
    provider: string;
    state: string;
    accounts: PendingConfirmationAccount[];
    ttlSeconds?: number;
  },
): Promise<void> {
  const ttl = input.ttlSeconds ?? PENDING_CONFIRMATION_TTL_SECONDS;
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  const { error } = await supabase.from('oauth_states').insert({
    state_hash: hashOAuthState(input.state),
    user_id: input.userId,
    provider: input.provider,
    nonce: PENDING_CONFIRMATION_NONCE,
    redirect_uri: '',
    expires_at: expiresAt,
    encrypted_context: encryptJson(
      {
        kind: PENDING_CONFIRMATION_KIND,
        provider: input.provider,
        accounts: input.accounts.map(serializeAccount),
      },
      { purpose: 'oauth-pending-confirmation', userId: input.userId, provider: input.provider },
    ),
  });
  if (error) {
    throw new Error(
      `Failed to store pending confirmation (code=${error.code ?? 'unknown'}): ${error.message}`,
    );
  }
}

export async function readPendingConfirmation(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<{ provider: string; accounts: PendingConfirmationAccount[] } | null> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('oauth_states')
    .select('provider,encrypted_context')
    .eq('state_hash', hashOAuthState(state))
    .eq('user_id', userId)
    .eq('nonce', PENDING_CONFIRMATION_NONCE)
    .gt('expires_at', nowIso)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to read pending confirmation: ${error.message}`);
  }
  if (data === null || data === undefined) return null;
  const rowProvider = typeof data.provider === 'string' ? data.provider : '';
  return parsePendingBlob(data.encrypted_context, rowProvider, {
    purpose: 'oauth-pending-confirmation',
    userId,
    provider: rowProvider,
  });
}

export async function claimPendingConfirmation(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<ClaimedPendingConfirmation | null> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('oauth_states')
    .delete()
    .eq('state_hash', hashOAuthState(state))
    .eq('user_id', userId)
    .eq('nonce', PENDING_CONFIRMATION_NONCE)
    .gt('expires_at', nowIso)
    .select('state_hash,user_id,provider,nonce,redirect_uri,created_at,expires_at,code_verifier,encrypted_context,pending_tokens,pending_blogs');
  if (error) {
    throw new Error(`Failed to consume pending confirmation: ${error.message}`);
  }
  if (!Array.isArray(data) || data.length === 0) return null;
  const row = data[0] as PendingConfirmationStateRow;
  const parsed = parsePendingBlob(row.encrypted_context, row.provider, {
    purpose: 'oauth-pending-confirmation',
    userId: row.user_id,
    provider: row.provider,
  });
  if (parsed === null) return null;
  return { row, provider: parsed.provider, accounts: parsed.accounts };
}

export async function restorePendingConfirmation(
  supabase: SupabaseClient<Database>,
  row: PendingConfirmationStateRow,
): Promise<void> {
  const { error } = await supabase.from('oauth_states').insert(row);
  if (error) {
    throw new Error(`Failed to restore pending confirmation: ${error.message}`);
  }
}

export function pendingConfirmationRedirect(
  requestUrl: string,
  provider: string,
  pendingState: string,
  originalState: string | null,
): NextResponse {
  const target = new URL('/accounts/connect/confirm', requestUrl);
  target.searchParams.set('state', pendingState);
  const requirement = (PROVIDER_CONNECT_REQUIREMENT as Record<string, { displayName: string }>)[provider];
  target.searchParams.set('provider', requirement?.displayName ?? provider);
  if (originalState !== null && originalState !== '') {
    target.searchParams.set('flow', hashOAuthState(originalState));
  }
  const response = NextResponse.redirect(target);
  clearOAuthFlowCookies(response);
  return response;
}
