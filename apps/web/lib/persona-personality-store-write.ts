import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { PersonaPersonalityAuthor } from '@/lib/contracts/persona-personality';
import { logger } from '@/lib/logger';
import { deleteR2Object, getR2ObjectText, putR2ObjectIfMatch } from '@/lib/storage/r2-objects';

export interface PersistSavedVersionInput {
  supabase: SupabaseClient;
  userId: string;
  personaId: string;
  markdown: string;
  author: PersonaPersonalityAuthor;
  reason: string | null;
  evidencePostIds: string[] | null;
  restoredFrom: number | null;
  writeId: string;
}

export interface PersistSavedVersionContext {
  nextVersion: number;
  currentKey: string;
  versionKey: string;
  contentType: string;
  previousMarkdown: string | null;
}

export type PersistSavedVersionResult =
  | { ok: true; savedAt: string }
  | { ok: false; message: string };

async function deleteVersionMetadata(input: PersistSavedVersionInput, nextVersion: number): Promise<void> {
  const { error } = await input.supabase
    .from('persona_personality_versions')
    .delete()
    .eq('persona_id', input.personaId)
    .eq('user_id', input.userId)
    .eq('version', nextVersion)
    .eq('write_id', input.writeId);
  if (error) throw new Error(`personality version metadata delete failed: ${error.message}`);
}

async function restoreCurrentObject(input: PersistSavedVersionInput, context: PersistSavedVersionContext): Promise<void> {
  const current = await getR2ObjectText(context.currentKey);
  if (current === null) {
    if (context.previousMarkdown === null) return;
    throw new Error('the current personality.md object is missing during compensation');
  }
  if (current.text === context.previousMarkdown) return;
  if (current.text !== input.markdown) {
    throw new Error('the current personality.md object changed during compensation; leaving it untouched');
  }
  if (context.previousMarkdown === null) {
    await deleteR2Object(context.currentKey);
    return;
  }
  const bytes = new TextEncoder().encode(context.previousMarkdown);
  await putR2ObjectIfMatch(context.currentKey, bytes, context.contentType, current.etag);
}

async function compensateFailedSave(input: PersistSavedVersionInput, context: PersistSavedVersionContext): Promise<void> {
  const steps: Array<() => Promise<void>> = [
    () => deleteVersionMetadata(input, context.nextVersion),
    () => deleteR2Object(context.versionKey),
    () => restoreCurrentObject(input, context),
  ];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      logger.error('[persona-personality] save compensation step failed', error, {
        userId: input.userId,
        personaId: input.personaId,
        version: context.nextVersion,
      });
    }
  }
}

export async function persistSavedVersion(
  input: PersistSavedVersionInput,
  context: PersistSavedVersionContext,
): Promise<PersistSavedVersionResult> {
  const savedAt = new Date().toISOString();
  const { error: insertError } = await input.supabase.from('persona_personality_versions').insert({
    persona_id: input.personaId,
    user_id: input.userId,
    version: context.nextVersion,
    author: input.author,
    reason: input.reason,
    evidence_post_ids: input.evidencePostIds,
    restored_from: input.restoredFrom,
    write_id: input.writeId,
    created_at: savedAt,
  });
  if (insertError) {
    await compensateFailedSave(input, context);
    return { ok: false, message: `personality version metadata failed: ${insertError.message}` };
  }
  const { error: updateError } = await input.supabase
    .from('personas')
    .update({ personality_version: context.nextVersion, personality_updated_at: savedAt })
    .eq('id', input.personaId)
    .eq('user_id', input.userId);
  if (updateError) {
    await compensateFailedSave(input, context);
    return { ok: false, message: `personality pointer failed: ${updateError.message}` };
  }
  return { ok: true, savedAt };
}
