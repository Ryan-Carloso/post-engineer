import 'server-only';

import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import {
  decryptTokens,
  encryptTokens,
  type AccountTokenEncryptionContext,
  type EncryptedTokenPayload,
} from '@/lib/token-crypto';
import { hashOAuthState } from '@/lib/oauth-connect';
import type { SocialTokenPayload } from '@/lib/social-accounts';
import type { OAuthTokenFields } from '@/lib/provider-http-shared';

export const PENDING_BLOG_SELECTION_TTL_SECONDS = 10 * 60;

export type PendingBlogStateRow = Database['public']['Tables']['oauth_states']['Row'];

export interface PendingBlogSelection<Blog> {
  tokens: SocialTokenPayload;
  blogs: Blog[];
}

export interface PendingBlogSelectionConfig<Blog> {
  provider: string;
  label: string;
  serializeBlog: (blog: Blog) => Record<string, unknown>;
  parseBlogs: (value: unknown) => Blog[] | null;
}

export function createPendingBlogState(): { state: string; nonce: string } {
  return {
    state: crypto.randomBytes(32).toString('base64url'),
    nonce: crypto.randomBytes(16).toString('hex'),
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

export function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function pendingTokenPayload(token: OAuthTokenFields): EncryptedTokenPayload {
  return {
    access_token: token.accessToken,
    ...(token.refreshToken === undefined ? {} : { refresh_token: token.refreshToken }),
    ...(token.tokenType === undefined ? {} : { token_type: token.tokenType }),
    ...(token.scope === undefined ? {} : { scope: token.scope }),
    expiry_date: token.expiresAt.getTime(),
  };
}

export async function storePendingBlogSelection<Blog>(
  config: PendingBlogSelectionConfig<Blog>,
  supabase: SupabaseClient<Database>,
  input: {
    userId: string;
    state: string;
    nonce: string;
    redirectUri: string;
    token: OAuthTokenFields;
    blogs: Blog[];
    ttlSeconds?: number;
  },
): Promise<void> {
  const ttl = input.ttlSeconds ?? PENDING_BLOG_SELECTION_TTL_SECONDS;
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  const { error } = await supabase.from('oauth_states').insert({
    state_hash: hashOAuthState(input.state),
    user_id: input.userId,
    provider: config.provider,
    nonce: input.nonce,
    redirect_uri: input.redirectUri,
    expires_at: expiresAt,
    pending_tokens: encryptTokens(pendingTokenPayload(input.token), {
      purpose: 'pending-blog-selection',
      userId: input.userId,
      provider: config.provider,
      accountId: input.state,
    }),
    pending_blogs: input.blogs.map(config.serializeBlog),
  });
  if (error) {
    throw new Error(`Failed to store ${config.label} pending selection (code=${error.code ?? 'unknown'}): ${error.message}`);
  }
}

export async function readPendingBlogs<Blog>(
  config: PendingBlogSelectionConfig<Blog>,
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<Blog[] | null> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('oauth_states')
    .select('pending_blogs')
    .eq('state_hash', hashOAuthState(state))
    .eq('user_id', userId)
    .eq('provider', config.provider)
    .gt('expires_at', nowIso)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to read ${config.label} pending selection: ${error.message}`);
  }
  if (data === null || data === undefined) return null;
  return config.parseBlogs(data.pending_blogs);
}

function pendingTokensOf(
  encrypted: unknown,
  context: AccountTokenEncryptionContext,
): SocialTokenPayload | null {
  if (typeof encrypted !== 'string' || encrypted === '') return null;
  try {
    const tokens = decryptTokens(encrypted, context);
    const accessToken = nonEmptyString(tokens.access_token);
    if (accessToken === null) return null;
    const refreshToken = nonEmptyString(tokens.refresh_token);
    const tokenType = nonEmptyString(tokens.token_type);
    const expiryDate = typeof tokens.expiry_date === 'number' ? tokens.expiry_date : undefined;
    return {
      access_token: accessToken,
      ...(refreshToken === null ? {} : { refresh_token: refreshToken }),
      ...(tokenType === null ? {} : { token_type: tokenType }),
      ...(typeof tokens.scope === 'string' && tokens.scope !== '' ? { scope: tokens.scope } : {}),
      ...(expiryDate === undefined ? {} : { expiry_date: expiryDate }),
    };
  } catch {
    return null;
  }
}

export async function readPendingBlogSelection<Blog>(
  config: PendingBlogSelectionConfig<Blog>,
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<PendingBlogSelection<Blog> | null> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('oauth_states')
    .select('pending_tokens,pending_blogs')
    .eq('state_hash', hashOAuthState(state))
    .eq('user_id', userId)
    .eq('provider', config.provider)
    .gt('expires_at', nowIso)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to read ${config.label} pending selection: ${error.message}`);
  }
  if (data === null || data === undefined) return null;
  const tokens = pendingTokensOf(data.pending_tokens, {
    purpose: 'pending-blog-selection',
    userId,
    provider: config.provider,
    accountId: state,
  });
  const blogs = config.parseBlogs(data.pending_blogs);
  if (tokens === null || blogs === null) return null;
  return { tokens, blogs };
}

export async function claimPendingBlogState(
  config: { provider: string; label: string },
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<PendingBlogStateRow | null> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('oauth_states')
    .delete()
    .eq('state_hash', hashOAuthState(state))
    .eq('user_id', userId)
    .eq('provider', config.provider)
    .gt('expires_at', nowIso)
    .select('state_hash,user_id,provider,nonce,redirect_uri,created_at,expires_at,code_verifier,pending_tokens,pending_blogs');
  if (error) {
    throw new Error(`Failed to consume ${config.label} pending selection: ${error.message}`);
  }
  if (!Array.isArray(data) || data.length === 0) return null;
  return data[0] as PendingBlogStateRow;
}

export async function restorePendingBlogState(
  config: { label: string },
  supabase: SupabaseClient<Database>,
  row: PendingBlogStateRow,
): Promise<void> {
  const { error } = await supabase.from('oauth_states').insert(row);
  if (error) {
    throw new Error(`Failed to restore ${config.label} pending selection: ${error.message}`);
  }
}
