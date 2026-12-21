import 'server-only';

import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import { decryptTokens, encryptTokens, type EncryptedTokenPayload } from '@/lib/token-crypto';
import { hashOAuthState } from '@/lib/oauth-connect';
import type { SocialTokenPayload } from '@/lib/social-accounts';
import type { BloggerBlog, BloggerToken } from '@/lib/blogger';

export const BLOGGER_PENDING_TTL_SECONDS = 10 * 60;
const BLOGGER_PROVIDER = 'blogger';

export interface BloggerPendingSelection {
  tokens: SocialTokenPayload;
  blogs: BloggerBlog[];
}

export function createBloggerPendingState(): { state: string; nonce: string } {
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

function serializeBlog(blog: BloggerBlog): Record<string, unknown> {
  return {
    id: blog.id,
    name: blog.name,
    url: blog.url,
    customDomain: blog.customDomain,
    avatarUrl: blog.avatarUrl,
  };
}

function parseBlog(value: unknown): BloggerBlog | null {
  if (!isRecord(value)) return null;
  const id = nonEmptyString(value.id)?.trim() ?? null;
  const name = nonEmptyString(value.name)?.trim() ?? null;
  const url = nonEmptyString(value.url)?.trim() ?? null;
  if (id === null || name === null || url === null) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  const customDomain = nullableString(value.customDomain);
  const avatarUrl = nullableString(value.avatarUrl);
  return {
    id,
    name,
    url,
    customDomain: customDomain === null ? null : customDomain,
    avatarUrl: avatarUrl === null ? null : avatarUrl,
  };
}

function parseBlogs(value: unknown): BloggerBlog[] | null {
  if (!Array.isArray(value)) return null;
  const blogs: BloggerBlog[] = [];
  for (const entry of value) {
    const blog = parseBlog(entry);
    if (blog === null) return null;
    blogs.push(blog);
  }
  return blogs.length === 0 ? null : blogs;
}

function pendingTokenPayload(token: BloggerToken): EncryptedTokenPayload {
  return {
    access_token: token.accessToken,
    ...(token.refreshToken === undefined ? {} : { refresh_token: token.refreshToken }),
    ...(token.tokenType === undefined ? {} : { token_type: token.tokenType }),
    ...(token.scope === undefined ? {} : { scope: token.scope }),
    expiry_date: token.expiresAt.getTime(),
  };
}

export async function storeBloggerPendingSelection(
  supabase: SupabaseClient<Database>,
  input: {
    userId: string;
    state: string;
    nonce: string;
    redirectUri: string;
    token: BloggerToken;
    blogs: BloggerBlog[];
    ttlSeconds?: number;
  },
): Promise<void> {
  const ttl = input.ttlSeconds ?? BLOGGER_PENDING_TTL_SECONDS;
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  const { error } = await supabase.from('oauth_states').insert({
    state_hash: hashOAuthState(input.state),
    user_id: input.userId,
    provider: BLOGGER_PROVIDER,
    nonce: input.nonce,
    redirect_uri: input.redirectUri,
    expires_at: expiresAt,
    pending_tokens: encryptTokens(pendingTokenPayload(input.token)),
    pending_blogs: input.blogs.map(serializeBlog),
  });
  if (error) {
    throw new Error(`Failed to store Blogger pending selection (code=${error.code ?? 'unknown'}): ${error.message}`);
  }
}

export async function readBloggerPendingBlogs(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<BloggerBlog[] | null> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('oauth_states')
    .select('pending_blogs')
    .eq('state_hash', hashOAuthState(state))
    .eq('user_id', userId)
    .eq('provider', BLOGGER_PROVIDER)
    .gt('expires_at', nowIso)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to read Blogger pending selection: ${error.message}`);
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

export async function readBloggerPendingSelection(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<BloggerPendingSelection | null> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('oauth_states')
    .select('pending_tokens,pending_blogs')
    .eq('state_hash', hashOAuthState(state))
    .eq('user_id', userId)
    .eq('provider', BLOGGER_PROVIDER)
    .gt('expires_at', nowIso)
    .maybeSingle();
  if (error) {
    throw new Error(`Failed to read Blogger pending selection: ${error.message}`);
  }
  if (data === null || data === undefined) return null;
  const tokens = pendingTokensOf(data.pending_tokens);
  const blogs = parseBlogs(data.pending_blogs);
  if (tokens === null || blogs === null) return null;
  return { tokens, blogs };
}

export async function consumeBloggerPendingState(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<boolean> {
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('oauth_states')
    .delete()
    .eq('state_hash', hashOAuthState(state))
    .eq('user_id', userId)
    .eq('provider', BLOGGER_PROVIDER)
    .gt('expires_at', nowIso)
    .select('state_hash');
  if (error) {
    throw new Error(`Failed to consume Blogger pending selection: ${error.message}`);
  }
  return Array.isArray(data) && data.length > 0;
}
