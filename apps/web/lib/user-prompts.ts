import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.gen';
import type { PromptKind, PromptVisibility } from '@/lib/contracts/prompts';
import { searchOrClause } from '@/lib/prompt-search';

type Db = SupabaseClient<Database>;

export type UserPromptRow = Database['public']['Tables']['user_prompts']['Row'] & { kind: PromptKind };

export type UserPromptSummaryRow = Omit<UserPromptRow, 'body'>;

type UserPromptInsert = Database['public']['Tables']['user_prompts']['Insert'] & { kind: PromptKind };
export type UserPromptUpdate = Database['public']['Tables']['user_prompts']['Update'] & { kind?: PromptKind };

const USER_PROMPT_LIST_LIMIT = 200;

const COLUMNS = 'id, owner_id, slug, title, body, visibility, kind, verified, created_at, updated_at';
const SUMMARY_COLUMNS = 'id, owner_id, slug, title, visibility, kind, verified, created_at, updated_at';

const UNIQUE_VIOLATION = '23505';
const TOTAL_LIMIT_SQLSTATE = 'PLM01';
const PUBLIC_LIMIT_SQLSTATE = 'PLM02';

export class UserPromptStoreError extends Error {
  readonly cause: unknown;

  constructor(operation: string, cause: unknown) {
    super(`user_prompts ${operation} failed`);
    this.name = 'UserPromptStoreError';
    this.cause = cause;
  }
}

export interface NewUserPrompt {
  slug: string;
  title: string;
  prompt: string;
  kind: PromptKind;
  visibility: PromptVisibility;
}

export interface UserPromptPatch {
  title?: string;
  prompt?: string;
  kind?: PromptKind;
  visibility?: PromptVisibility;
}

export type PromptLimit = 'total' | 'public';

export type WriteOutcome =
  | { kind: 'saved'; row: UserPromptRow }
  | { kind: 'not_found' }
  | { kind: 'slug_taken' }
  | { kind: 'limit_reached'; limit: PromptLimit };

function fail(operation: string, error: unknown): never {
  throw new UserPromptStoreError(operation, error);
}

function isUniqueViolation(error: { code?: string }): boolean {
  return error.code === UNIQUE_VIOLATION;
}

function limitReached(error: { code?: string }): PromptLimit | null {
  if (error.code === TOTAL_LIMIT_SQLSTATE) return 'total';
  if (error.code === PUBLIC_LIMIT_SQLSTATE) return 'public';
  return null;
}

export async function createUserPrompt(db: Db, ownerId: string, input: NewUserPrompt): Promise<WriteOutcome> {
  const values: UserPromptInsert = {
    owner_id: ownerId,
    slug: input.slug,
    title: input.title,
    body: input.prompt,
    kind: input.kind,
    visibility: input.visibility,
  };
  const { data, error } = await db.from('user_prompts').insert(values).select(COLUMNS).single();
  if (error !== null) {
    const limit = limitReached(error);
    if (limit !== null) return { kind: 'limit_reached', limit };
    if (isUniqueViolation(error)) return { kind: 'slug_taken' };
    return fail('insert', error);
  }
  return { kind: 'saved', row: data as UserPromptRow };
}

export async function findOwnUserPrompt(db: Db, ownerId: string, slug: string): Promise<UserPromptRow | null> {
  const { data, error } = await db
    .from('user_prompts')
    .select(COLUMNS)
    .eq('owner_id', ownerId)
    .eq('slug', slug)
    .maybeSingle();
  if (error !== null) return fail('find own', error);
  return data as UserPromptRow | null;
}

function withSearchTerms<Query extends { or: (filters: string) => Query }>(query: Query, terms: string[]): Query {
  return terms.reduce((next, term) => next.or(searchOrClause(term)), query);
}

export async function listOwnUserPrompts(
  db: Db,
  ownerId: string,
  terms: string[] = [],
  kind?: PromptKind,
  ids?: string[],
): Promise<UserPromptSummaryRow[]> {
  if (ids !== undefined && ids.length === 0) return [];
  const base = db.from('user_prompts').select(SUMMARY_COLUMNS).eq('owner_id', ownerId);
  const scoped = ids === undefined ? base : base.in('id', ids);
  const filtered = kind === undefined ? scoped : scoped.eq('kind', kind);
  const { data, error } = await withSearchTerms(filtered, terms)
    .order('created_at', { ascending: false })
    .order('slug', { ascending: true })
    .limit(USER_PROMPT_LIST_LIMIT);
  if (error !== null) return fail('list own', error);
  return data as UserPromptSummaryRow[];
}

export async function listOwnPromptSlugs(db: Db, ownerId: string, kind?: PromptKind): Promise<string[]> {
  const base = db.from('user_prompts').select('slug').eq('owner_id', ownerId);
  const filtered = kind === undefined ? base : base.eq('kind', kind);
  const { data, error } = await filtered.limit(USER_PROMPT_LIST_LIMIT);
  if (error !== null) return fail('list own slugs', error);
  return data.map((row) => row.slug);
}

export async function listPublicUserPrompts(db: Db, terms: string[] = [], kind?: PromptKind): Promise<UserPromptSummaryRow[]> {
  const base = db.from('user_prompts').select(SUMMARY_COLUMNS).eq('visibility', 'public');
  const filtered = kind === undefined ? base : base.eq('kind', kind);
  const { data, error } = await withSearchTerms(filtered, terms)
    .order('verified', { ascending: false })
    .order('created_at', { ascending: false })
    .order('slug', { ascending: true })
    .limit(USER_PROMPT_LIST_LIMIT);
  if (error !== null) return fail('list public', error);
  return data as UserPromptSummaryRow[];
}

export async function findPublicUserPrompt(db: Db, slug: string): Promise<UserPromptRow | null> {
  const { data, error } = await db
    .from('user_prompts')
    .select(COLUMNS)
    .eq('visibility', 'public')
    .eq('slug', slug)
    .maybeSingle();
  if (error !== null) return fail('find public', error);
  return data as UserPromptRow | null;
}

export async function updateOwnUserPrompt(
  db: Db,
  ownerId: string,
  slug: string,
  patch: UserPromptPatch,
): Promise<WriteOutcome> {
  const columns: UserPromptUpdate = {};
  if (patch.title !== undefined) columns.title = patch.title;
  if (patch.prompt !== undefined) columns.body = patch.prompt;
  if (patch.kind !== undefined) columns.kind = patch.kind;
  if (patch.visibility !== undefined) columns.visibility = patch.visibility;
  const { data, error } = await db
    .from('user_prompts')
    .update(columns)
    .eq('owner_id', ownerId)
    .eq('slug', slug)
    .select(COLUMNS)
    .maybeSingle();
  if (error !== null) {
    const limit = limitReached(error);
    if (limit !== null) return { kind: 'limit_reached', limit };
    if (isUniqueViolation(error)) return { kind: 'slug_taken' };
    return fail('update own', error);
  }
  return data === null ? { kind: 'not_found' } : { kind: 'saved', row: data as UserPromptRow };
}

export async function deleteOwnUserPrompt(db: Db, ownerId: string, slug: string): Promise<boolean> {
  const { data, error } = await db
    .from('user_prompts')
    .delete()
    .eq('owner_id', ownerId)
    .eq('slug', slug)
    .select('id');
  if (error !== null) return fail('delete own', error);
  return data.length > 0;
}
