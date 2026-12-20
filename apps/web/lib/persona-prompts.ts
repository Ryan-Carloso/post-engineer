import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { PromptPersonaSchema, type PromptPersona } from '@/lib/contracts/prompts';
import type { Database } from '@/lib/supabase/database.gen';
import { findOwnUserPrompt } from '@/lib/user-prompts';

type Db = SupabaseClient<Database>;

const PROMPT_NOT_FOUND_SQLSTATE = 'PT404';
const PERSONA_NOT_FOUND_SQLSTATE = 'PT400';

export class PersonaPromptStoreError extends Error {
  readonly cause: unknown;

  constructor(operation: string, cause: unknown) {
    super(`persona_prompts ${operation} failed`);
    this.name = 'PersonaPromptStoreError';
    this.cause = cause;
  }
}

export type PromptPersonaWriteOutcome =
  | { kind: 'saved'; personas: PromptPersona[] }
  | { kind: 'not_found' }
  | { kind: 'unknown_persona' };

export async function listPromptIdsForPersona(db: Db, personaId: string): Promise<string[]> {
  const { data, error } = await db.from('persona_prompts').select('prompt_id').eq('persona_id', personaId);
  if (error !== null) throw new PersonaPromptStoreError('list persona prompt ids', error);
  return data.map((row) => row.prompt_id);
}

export async function listPromptPersonas(db: Db, promptId: string, ownerId: string): Promise<PromptPersona[]> {
  const { data: personas, error: personasError } = await db
    .from('personas')
    .select('id, name')
    .eq('user_id', ownerId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: true });
  if (personasError !== null) throw new PersonaPromptStoreError('list personas', personasError);

  const { data: links, error: linksError } = await db
    .from('persona_prompts')
    .select('persona_id')
    .eq('prompt_id', promptId);
  if (linksError !== null) throw new PersonaPromptStoreError('list links', linksError);

  const linked = new Set(links.map((row) => row.persona_id));
  return personas.map((persona) => ({ id: persona.id, name: persona.name, linked: linked.has(persona.id) }));
}

export async function setPromptPersonas(
  db: Db,
  ownerId: string,
  slug: string,
  personaIds: string[],
): Promise<PromptPersonaWriteOutcome> {
  const prompt = await findOwnUserPrompt(db, ownerId, slug);
  if (prompt === null) return { kind: 'not_found' };

  const { data, error } = await db.rpc('set_prompt_personas', {
    p_user_id: ownerId,
    p_prompt_id: prompt.id,
    p_persona_ids: personaIds,
  });
  if (error !== null) {
    if (error.code === PROMPT_NOT_FOUND_SQLSTATE) return { kind: 'not_found' };
    if (error.code === PERSONA_NOT_FOUND_SQLSTATE) return { kind: 'unknown_persona' };
    throw new PersonaPromptStoreError('set', error);
  }

  const parsed = PromptPersonaSchema.array().safeParse(data);
  if (!parsed.success) throw new PersonaPromptStoreError('set shape', parsed.error);
  return { kind: 'saved', personas: parsed.data };
}
