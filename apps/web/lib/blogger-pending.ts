import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import type { BloggerBlog, BloggerToken } from '@/lib/blogger';
import {
  PENDING_BLOG_SELECTION_TTL_SECONDS,
  claimPendingBlogState,
  createPendingBlogState,
  isRecord,
  nonEmptyString,
  nullableString,
  readPendingBlogSelection,
  readPendingBlogs,
  storePendingBlogSelection,
  type PendingBlogSelection,
  type PendingBlogSelectionConfig,
} from '@/lib/pending-blog-selection';

export const BLOGGER_PENDING_TTL_SECONDS = PENDING_BLOG_SELECTION_TTL_SECONDS;

export type BloggerPendingSelection = PendingBlogSelection<BloggerBlog>;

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
  return {
    id,
    name,
    url,
    customDomain: nullableString(value.customDomain),
    avatarUrl: nullableString(value.avatarUrl),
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

const CONFIG: PendingBlogSelectionConfig<BloggerBlog> = {
  provider: 'blogger',
  label: 'Blogger',
  serializeBlog,
  parseBlogs,
};

export const createBloggerPendingState = createPendingBlogState;

export function storeBloggerPendingSelection(
  supabase: SupabaseClient<Database>,
  input: { userId: string; state: string; nonce: string; redirectUri: string; token: BloggerToken; blogs: BloggerBlog[]; ttlSeconds?: number },
): Promise<void> {
  return storePendingBlogSelection(CONFIG, supabase, input);
}

export function readBloggerPendingBlogs(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<BloggerBlog[] | null> {
  return readPendingBlogs(CONFIG, supabase, state, userId);
}

export function readBloggerPendingSelection(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<BloggerPendingSelection | null> {
  return readPendingBlogSelection(CONFIG, supabase, state, userId);
}

export async function consumeBloggerPendingState(
  supabase: SupabaseClient<Database>,
  state: string,
  userId: string,
): Promise<boolean> {
  const row = await claimPendingBlogState(CONFIG, supabase, state, userId);
  return row !== null;
}
