import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import type { TumblrBlog, TumblrToken } from '@/lib/tumblr';
import { normalizeTumblrBlogName } from '@/lib/tumblr-blog-name';
import {
  PENDING_BLOG_SELECTION_TTL_SECONDS,
  claimPendingBlogState,
  createPendingBlogState,
  isRecord,
  nonEmptyString,
  nullableString,
  readPendingBlogSelection,
  readPendingBlogs,
  restorePendingBlogState,
  storePendingBlogSelection,
  type PendingBlogSelection,
  type PendingBlogSelectionConfig,
  type PendingBlogStateRow,
} from '@/lib/pending-blog-selection';

export const TUMBLR_PENDING_TTL_SECONDS = PENDING_BLOG_SELECTION_TTL_SECONDS;

export type TumblrPendingSelection = PendingBlogSelection<TumblrBlog>;
export type TumblrPendingStateRow = PendingBlogStateRow;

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
  return {
    identifier,
    uuid: uuid === null ? undefined : uuid,
    name,
    title: nullableString(value.title),
    url: nullableString(value.url),
    avatarUrl: nullableString(value.avatarUrl),
  };
}

function parseBlogs(value: unknown): TumblrBlog[] | null {
  if (!Array.isArray(value)) return null;
  const blogs: TumblrBlog[] = [];
  for (const entry of value) {
    const blog = parseBlog(entry);
    if (blog !== null) blogs.push(blog);
  }
  return blogs.length === 0 ? null : blogs;
}

const CONFIG: PendingBlogSelectionConfig<TumblrBlog> = {
  provider: 'tumblr',
  label: 'Tumblr',
  serializeBlog,
  parseBlogs,
};

export const createTumblrPendingState = createPendingBlogState;

export function storeTumblrPendingSelection(
  supabase: SupabaseClient<Database>,
  input: { userId: string; state: string; nonce: string; redirectUri: string; token: TumblrToken; blogs: TumblrBlog[]; ttlSeconds?: number },
): Promise<void> {
  return storePendingBlogSelection(CONFIG, supabase, input);
}

export function readTumblrPendingBlogs(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<TumblrBlog[] | null> {
  return readPendingBlogs(CONFIG, supabase, state, userId);
}

export function readTumblrPendingSelection(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<TumblrPendingSelection | null> {
  return readPendingBlogSelection(CONFIG, supabase, state, userId);
}

export function claimTumblrPendingState(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<TumblrPendingStateRow | null> {
  return claimPendingBlogState(CONFIG, supabase, state, userId);
}

export function restoreTumblrPendingState(
  supabase: SupabaseClient<Database>,
  row: TumblrPendingStateRow,
): Promise<void> {
  return restorePendingBlogState(CONFIG, supabase, row);
}
