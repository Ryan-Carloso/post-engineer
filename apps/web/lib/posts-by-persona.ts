import type { SupabaseClient } from '@supabase/supabase-js';

export interface PersonaScope {
  personaIds: readonly string[];
  withUnassigned: boolean;
}

const POSTGREST_MAX_ROWS = 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function selectPosts(supabase: SupabaseClient, scope: PersonaScope | null, columns: string) {
  if (scope === null) return supabase.from('scheduled_posts').select<string, Record<string, unknown>>(columns);
  const posts = supabase.from('scheduled_posts_by_persona').select<string, Record<string, unknown>>(columns);
  if (!scope.withUnassigned) return posts.in('persona_id', [...scope.personaIds]);
  if (scope.personaIds.length === 0) return posts.is('persona_id', null);
  for (const id of scope.personaIds) {
    if (!UUID_RE.test(id)) throw new Error('invalid persona scope');
  }
  return posts.or(`persona_id.is.null,persona_id.in.(${scope.personaIds.join(',')})`);
}

interface PostsPage {
  data: Record<string, unknown>[] | null;
  error: unknown;
}

export async function fetchPostsUpTo(
  buildQuery: () => { range: (from: number, to: number) => PromiseLike<PostsPage> },
  maxRows: number,
): Promise<PostsPage & { data: Record<string, unknown>[] }> {
  const rows: Record<string, unknown>[] = [];
  while (rows.length < maxRows) {
    const pageSize = Math.min(POSTGREST_MAX_ROWS, maxRows - rows.length);
    const { data, error } = await buildQuery().range(rows.length, rows.length + pageSize - 1);
    if (error) return { data: rows, error };
    if (data === null) break;
    const page = data;
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return { data: rows, error: null };
}
