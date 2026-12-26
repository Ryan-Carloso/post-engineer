import type { SupabaseClient } from '@supabase/supabase-js';

export interface PersonaScope {
  personaIds: readonly string[];
  withUnassigned: boolean;
}

export function selectPosts(supabase: SupabaseClient, scope: PersonaScope | null, columns: string) {
  if (scope === null) return supabase.from('scheduled_posts').select<string, Record<string, unknown>>(columns);
  const posts = supabase.from('scheduled_posts_by_persona').select<string, Record<string, unknown>>(columns);
  if (!scope.withUnassigned) return posts.in('persona_id', [...scope.personaIds]);
  if (scope.personaIds.length === 0) return posts.is('persona_id', null);
  return posts.or(`persona_id.is.null,persona_id.in.(${scope.personaIds.join(',')})`);
}
