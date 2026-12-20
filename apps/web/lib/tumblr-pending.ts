import 'server-only';

import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import { decryptTokens, encryptTokens, type EncryptedTokenPayload } from '@/lib/token-crypto';
import { hashOAuthState } from '@/lib/oauth-connect';
import type { SocialTokenPayload } from '@/lib/social-accounts';
import type { TumblrBlog, TumblrToken } from '@/lib/tumblr';
import { normalizeTumblrBlogName } from '@/lib/tumblr-blog-name';

export const TUMBLR_PENDING_TTL_SECONDS = 10 * 60;
const TUMBLR_PROVIDER = 'tumblr';

export interface TumblrPendingSelection {
  tokens: SocialTokenPayload;
  blogs: TumblrBlog[];
}

export function createTumblrPendingState(): { state: string; nonce: string } {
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

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function serializeBlog(blog: TumblrBlog): Record<string, unknown> {
  return {
    identifier: blog.identifier,
    uuid: blog.uuid === undefined ? null : blog.uuid,
    name: blog.name,
    title: blog.title,
    url: blog.url,
    avatarUrl: blog.avatarUrl,
  };
}

function parseBlog(value: unknown): TumblrBlog | null {
  if (!isRecord(value)) return null;
  const identifier = nonEmptyString(value.identifier)?.trim() ?? null;
  const name = normalizeTumblrBlogName(value.name);
  if (identifier === null || identifier === '' || name === null) return null;
  const uuid = nullableString(value.uuid);
  const title = nullableString(value.title);
  const url = nullableString(value.url);
  const avatarUrl = nullableString(value.avatarUrl);
  return {
    identifier,
    uuid: uuid === null ? undefined : uuid,
    name,
    title,
    url,
    avatarUrl,
  };
}

function parseBlogs(value: unknown): TumblrBlog[] | null {
  if (!Array.isArray(value)) return null;
  const blogs: TumblrBlog[] = [];
  for (const entry of value) {
    const blog = parseBlog(entry);
    if (blog === null) return null;
    blogs.push(blog);
  }
  return blogs.length === 0 ? null : blogs;
}

function pendingTokenPayload(token: TumblrToken): EncryptedTokenPayload {
  return {
    access_token: token.accessToken,
    ...(token.refreshToken === undefined ? {} : { refresh_token: token.refreshToken }),
    ...(token.tokenType === undefined ? {} : { token_type: token.tokenType }),
    ...(token.scope === undefined ? {} : { scope: token.scope }),
    expiry_date: token.expiresAt.getTime(),
  };
}

export async function storeTumblrPendingSelection(
  supabase: SupabaseClient<Database>,
  input: {
    userId: string;
    state: string;
    nonce: string;
    redirectUri: string;
    token: TumblrToken;
    blogs: TumblrBlog[];
    ttlSeconds?: number;
  },
): Promise<void> {
  const ttl = input.ttlSeconds ?? TUMBLR_PENDING_TTL_SECONDS;
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  const { error } = await supabase.from('oauth_states').insert({
    state_hash: hashOAuthState(input.state),
    user_id: input.userId,
    provider: TUMBLR_PROVIDER,
    nonce: input.nonce,
    redirect_uri: input.redirectUri,
    expires_at: expiresAt,
    pending_tokens: encryptTokens(pendingTokenPayload(input.token)),
    pending_blogs: input.blogs.map(serializeBlog),
  });
  if (error) {
    throw new Error(`Failed to store Tumblr pending selection (code=${error.code ?? 'unknown'}): ${error.message}`);
  }
}

export async function readTumblrPendingBlogs(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<TumblrBlog[] | null> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('oauth_states')
    .select('pending_blogs')
    .eq('state_hash', hashOAuthState(state))
    .eq('user_id', userId)
    .eq('provider', TUMBLR_PROVIDER)
    .gt('expires_at', nowIso)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to read Tumblr pending selection: ${error.message}`);
  }
  if (data === null || data === undefined) return null;
  return parseBlogs(data.pending_blogs);
}

function pendingTokensOf(encrypted: unknown): SocialTokenPayload | null {
  if (typeof encrypted !== 'string' || encrypted === '') return null;
  try {
    const tokens = decryptTokens(encrypted);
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

export async function readTumblrPendingSelection(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<TumblrPendingSelection | null> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('oauth_states')
    .select('pending_tokens,pending_blogs')
    .eq('state_hash', hashOAuthState(state))
    .eq('user_id', userId)
    .eq('provider', TUMBLR_PROVIDER)
    .gt('expires_at', nowIso)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to read Tumblr pending selection: ${error.message}`);
  }
  if (data === null || data === undefined) return null;
  const tokens = pendingTokensOf(data.pending_tokens);
  const blogs = parseBlogs(data.pending_blogs);
  if (tokens === null || blogs === null) return null;
  return { tokens, blogs };
}

export type TumblrPendingStateRow = Database['public']['Tables']['oauth_states']['Row'];

export async function claimTumblrPendingState(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<TumblrPendingStateRow | null> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('oauth_states')
    .delete()
    .eq('state_hash', hashOAuthState(state))
    .eq('user_id', userId)
    .eq('provider', TUMBLR_PROVIDER)
    .gt('expires_at', nowIso)
    .select('state_hash,user_id,provider,nonce,redirect_uri,created_at,expires_at,code_verifier,pending_tokens,pending_blogs');
  if (error) {
    throw new Error(`Failed to consume Tumblr pending selection: ${error.message}`);
  }
  if (!Array.isArray(data) || data.length === 0) return null;
  return data[0] as TumblrPendingStateRow;
}

export async function restoreTumblrPendingState(
  supabase: SupabaseClient<Database>,
  row: TumblrPendingStateRow,
): Promise<void> {
  const { error } = await supabase.from('oauth_states').insert(row);
  if (error) {
    throw new Error(`Failed to restore Tumblr pending selection: ${error.message}`);
  }
}
