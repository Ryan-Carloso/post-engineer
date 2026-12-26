import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { logger } from '@/lib/logger';
import {
  PERSONA_MEMORY_KINDS,
  type PersonaMemory,
  type PersonaMemoryKind,
} from '@/lib/contracts/persona-memory';

export const MEMORY_COLUMNS = 'id, persona_id, kind, content, source, pinned, created_at, updated_at';

function isKind(value: unknown): value is PersonaMemoryKind {
  return typeof value === 'string' && (PERSONA_MEMORY_KINDS as readonly string[]).includes(value);
}

export function memoryFromRow(row: unknown): PersonaMemory | null {
  if (typeof row !== 'object' || row === null) return null;
  const record = row as Record<string, unknown>;
  if (
    typeof record.id !== 'string' ||
    typeof record.persona_id !== 'string' ||
    !isKind(record.kind) ||
    typeof record.content !== 'string' ||
    typeof record.source !== 'string' ||
    typeof record.pinned !== 'boolean' ||
    typeof record.created_at !== 'string' ||
    typeof record.updated_at !== 'string'
  ) {
    return null;
  }
  return {
    id: record.id,
    personaId: record.persona_id,
    kind: record.kind,
    content: record.content,
    source: record.source,
    pinned: record.pinned,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
  };
}

function memoriesFromRows(rows: unknown): PersonaMemory[] {
  if (!Array.isArray(rows)) return [];
  return rows.map(memoryFromRow).filter((memory): memory is PersonaMemory => memory !== null);
}

export async function personaExists(supabase: SupabaseClient, userId: string, personaId: string): Promise<boolean | null> {
  const { data, error } = await supabase
    .from('personas')
    .select('id')
    .eq('id', personaId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logger.error('[persona-memory] persona lookup failed', { persona_id: personaId, code: error.code });
    return null;
  }
  return data !== null;
}

export async function listMemories(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  options: { kind?: PersonaMemoryKind; limit: number },
): Promise<{ memories: PersonaMemory[]; total: number } | null> {
  let query = supabase
    .from('persona_memories')
    .select(MEMORY_COLUMNS, { count: 'exact' })
    .eq('persona_id', personaId)
    .eq('user_id', userId);
  if (options.kind !== undefined) query = query.eq('kind', options.kind);
  const { data, error, count } = await query
    .order('pinned', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(options.limit);
  if (error) {
    logger.error('[persona-memory] list failed', { persona_id: personaId, code: error.code });
    return null;
  }
  const memories = memoriesFromRows(data);
  return { memories, total: typeof count === 'number' ? count : memories.length };
}
