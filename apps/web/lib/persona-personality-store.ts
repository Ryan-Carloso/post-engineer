import 'server-only';

import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  PERSONA_PERSONALITY_AUTHORS,
  PERSONA_PERSONALITY_REASON_MAX_LENGTH,
  parsePersonaPersonalityValue,
  type PersonaPersonalityAuthor,
  type PersonaPersonalityVersion,
} from '@/lib/contracts/persona-personality';
import { renderPersonaPersonalityMarkdown } from '@/lib/contracts/persona-personality-markdown';
import {
  deleteR2Object,
  getR2ObjectText,
  putR2ObjectIfAbsent,
  putR2ObjectIfMatch,
  R2PreconditionFailedError,
} from '@/lib/storage/r2-objects';

const CONTENT_TYPE = 'text/markdown; charset=utf-8';

const PersonaRowSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  personality_version: z.number().int().positive().nullable(),
  personality_updated_at: z.string().nullable(),
});

const VersionRowSchema = z.object({
  version: z.number().int().positive(),
  author: z.enum(PERSONA_PERSONALITY_AUTHORS),
  reason: z.string().max(PERSONA_PERSONALITY_REASON_MAX_LENGTH).nullable(),
  evidence_post_ids: z.array(z.string()).nullable(),
  restored_from: z.number().int().positive().nullable(),
  write_id: z.string().uuid(),
  created_at: z.string(),
});

type VersionRow = z.infer<typeof VersionRowSchema>;
type PersonaRow = z.infer<typeof PersonaRowSchema>;

interface ImportedVersion {
  version: number; markdown: string; author: PersonaPersonalityAuthor; reason: string | null;
  evidencePostIds: string[] | null; restoredFrom: number | null; createdAt: string; writeId: string;
}

export interface StoredPersonality {
  name: string;
  markdown: string;
  version: number | null;
  updatedAt: string | null;
}

export interface SavedPersonality {
  markdown: string;
  version: number;
  updatedAt: string;
}

export type PersonalityStoreErrorCode =
  | 'not_found'
  | 'conflict'
  | 'version_not_found'
  | 'storage'
  | 'invalid';

export class PersonalityStoreError extends Error {
  constructor(
    readonly code: PersonalityStoreErrorCode,
    message: string,
    readonly currentVersion: number | null = null,
  ) {
    super(message);
    this.name = 'PersonalityStoreError';
  }
}

export function personalityMarkdownKey(userId: string, personaId: string): string {
  return `users/${userId}/personas/${personaId}/personality.md`;
}

export function personalityVersionKey(userId: string, personaId: string, version: number): string {
  return `users/${userId}/personas/${personaId}/versions/${version}.md`;
}

function personalityTestSummaryKey(
  userId: string,
  personaId: string,
  date: string,
  variable: string,
  testId: string,
): string {
  return `users/${userId}/personas/${personaId}/tests/${date}-${variable}-${testId}.md`;
}

async function readPersonaRow(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
): Promise<z.infer<typeof PersonaRowSchema> | null> {
  const { data, error } = await supabase
    .from('personas')
    .select('id, name, personality_version, personality_updated_at')
    .eq('id', personaId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new PersonalityStoreError('storage', `persona lookup failed: ${error.message}`);
  if (data === null) return null;
  const parsed = PersonaRowSchema.safeParse(data);
  if (!parsed.success) throw new PersonalityStoreError('storage', 'persona row returned an unexpected shape');
  return parsed.data;
}

function appendMissingImportedVersions(imported: ImportedVersion[], persona: PersonaRow, currentMarkdown: string): number {
  let latestVersion = imported.reduce((max, item) => Math.max(max, item.version), 0);
  if (imported.length === 0) {
    latestVersion = 1;
    imported.push({
      version: 1,
      markdown: persona.personality_version === null ? currentMarkdown : renderPersonaPersonalityMarkdown(null),
      author: 'migration',
      reason: 'initial',
      evidencePostIds: null,
      restoredFrom: null,
      createdAt: new Date().toISOString(),
      writeId: randomUUID(),
    });
  }
  const latestMarkdown = imported.find((item) => item.version === latestVersion)?.markdown ?? currentMarkdown;
  if (currentMarkdown !== latestMarkdown) {
    latestVersion += 1;
    imported.push({
      version: latestVersion,
      markdown: currentMarkdown,
      author: 'migration',
      reason: 'imported current personality',
      evidencePostIds: null,
      restoredFrom: null,
      createdAt: new Date().toISOString(),
      writeId: randomUUID(),
    });
  }
  return latestVersion;
}

async function persistImportedVersions(supabase: SupabaseClient, userId: string, personaId: string, imported: ImportedVersion[]): Promise<void> {
  for (const item of imported) {
    const versionObject = await getR2ObjectText(personalityVersionKey(userId, personaId, item.version));
    if (versionObject === null) {
      await putR2ObjectIfAbsent(
        personalityVersionKey(userId, personaId, item.version),
        new TextEncoder().encode(item.markdown),
        CONTENT_TYPE,
      );
    }
    const { error } = await supabase.from('persona_personality_versions').insert({
      persona_id: personaId,
      user_id: userId,
      version: item.version,
      author: item.author,
      reason: item.reason,
      evidence_post_ids: item.evidencePostIds,
      restored_from: item.restoredFrom,
      write_id: item.writeId,
      created_at: item.createdAt,
    });
    if (error && error.code !== '23505') {
      throw new PersonalityStoreError('storage', `personality import metadata failed: ${error.message}`);
    }
  }
}

async function importLegacyIfNeeded(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  persona: z.infer<typeof PersonaRowSchema>,
): Promise<z.infer<typeof PersonaRowSchema>> {
  const currentImport = await supabase
    .from('persona_personality_import')
    .select('bible, bible_updated_at')
    .eq('persona_id', personaId)
    .eq('user_id', userId)
    .maybeSingle();
  if (currentImport.error) throw new PersonalityStoreError('storage', `personality import read failed: ${currentImport.error.message}`);
  const versionsImport = await supabase
    .from('persona_personality_import_versions')
    .select('version, bible, author, reason, evidence_post_ids, restored_from, created_at')
    .eq('persona_id', personaId)
    .eq('user_id', userId)
    .order('version', { ascending: true });
  if (versionsImport.error) throw new PersonalityStoreError('storage', `personality import history read failed: ${versionsImport.error.message}`);
  const rows = Array.isArray(versionsImport.data) ? versionsImport.data : [];
  const currentImportData = currentImport.data;
  if (rows.length === 0 && currentImportData === null) return persona;

  const imported = rows.flatMap((raw) => {
    const parsedRow = z
      .object({
        version: z.number().int().positive(),
        bible: z.unknown(),
        author: z.enum(PERSONA_PERSONALITY_AUTHORS),
        reason: z.string().nullable(),
        evidence_post_ids: z.array(z.string()).nullable(),
        restored_from: z.number().int().positive().nullable(),
        created_at: z.string(),
      })
      .safeParse(raw);
    if (!parsedRow.success) return [];
    const parsedBible = parsePersonaPersonalityValue(parsedRow.data.bible, 'personality');
    if (!parsedBible.ok) return [];
    return [
      {
        version: parsedRow.data.version,
        markdown: renderPersonaPersonalityMarkdown(parsedBible.value),
        author: parsedRow.data.author,
        reason: parsedRow.data.reason,
        evidencePostIds: parsedRow.data.evidence_post_ids,
        restoredFrom: parsedRow.data.restored_from,
        createdAt: parsedRow.data.created_at,
        writeId: randomUUID(),
      },
    ];
  });

  const currentBible = currentImportData === null ? null : currentImportData.bible;
  const parsedCurrent = currentBible === null || currentBible === undefined ? null : parsePersonaPersonalityValue(currentBible, 'personality');
  const currentMarkdown = parsedCurrent?.ok
    ? renderPersonaPersonalityMarkdown(parsedCurrent.value)
    : renderPersonaPersonalityMarkdown(null);

  const latestVersion = appendMissingImportedVersions(imported, persona, currentMarkdown);

  await persistImportedVersions(supabase, userId, personaId, imported);

  const currentKey = personalityMarkdownKey(userId, personaId);
  const currentObject = await getR2ObjectText(currentKey);
  const finalMarkdown = imported.find((item) => item.version === latestVersion)?.markdown ?? currentMarkdown;
  if (currentObject === null || currentObject.text !== finalMarkdown) {
    await putR2ObjectIfMatch(currentKey, new TextEncoder().encode(finalMarkdown), CONTENT_TYPE, currentObject?.etag ?? null);
  }
  const savedAt = new Date().toISOString();
  const { error: updateError } = await supabase
    .from('personas')
    .update({ personality_version: latestVersion, personality_updated_at: savedAt })
    .eq('id', personaId)
    .eq('user_id', userId);
  if (updateError) throw new PersonalityStoreError('storage', `personality import pointer failed: ${updateError.message}`);
  await supabase.from('persona_personality_import_versions').delete().eq('persona_id', personaId).eq('user_id', userId);
  await supabase.from('persona_personality_import').delete().eq('persona_id', personaId).eq('user_id', userId);
  return { ...persona, personality_version: latestVersion, personality_updated_at: savedAt };
}

export async function loadPersonaPersonality(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
): Promise<StoredPersonality | null> {
  const row = await readPersonaRow(supabase, userId, personaId);
  if (row === null) return null;
  const persona = await importLegacyIfNeeded(supabase, userId, personaId, row);
  if (persona.personality_version === null) {
    return { name: persona.name, markdown: renderPersonaPersonalityMarkdown(null), version: null, updatedAt: null };
  }
  const current = await getR2ObjectText(personalityMarkdownKey(userId, personaId));
  if (current === null) {
    throw new PersonalityStoreError('storage', 'the current personality.md object is missing');
  }
  return {
    name: persona.name,
    markdown: current.text,
    version: persona.personality_version,
    updatedAt: persona.personality_updated_at,
  };
}

function versionFromRow(row: VersionRow, markdown: string): PersonaPersonalityVersion {
  return {
    version: row.version,
    author: row.author,
    reason: row.reason,
    evidencePostIds: row.evidence_post_ids,
    restoredFrom: row.restored_from,
    createdAt: row.created_at,
    markdown,
  };
}

async function loadVersionObject(userId: string, personaId: string, version: number): Promise<string> {
  const object = await getR2ObjectText(personalityVersionKey(userId, personaId, version));
  if (object === null) throw new PersonalityStoreError('storage', `personality version ${version} object is missing`);
  return object.text;
}

export interface VersionPageQuery {
  personaId: string;
  userId: string;
  limit: number;
  before: number | null;
}

export interface VersionPage {
  versions: PersonaPersonalityVersion[];
  nextBefore: number | null;
}

export async function listPersonaPersonalityVersions(
  supabase: SupabaseClient,
  query: VersionPageQuery,
): Promise<VersionPage> {
  const persona = await readPersonaRow(supabase, query.userId, query.personaId);
  if (persona === null) throw new PersonalityStoreError('not_found', 'persona not found');
  await importLegacyIfNeeded(supabase, query.userId, query.personaId, persona);
  let request = supabase
    .from('persona_personality_versions')
    .select('version, author, reason, evidence_post_ids, restored_from, write_id, created_at')
    .eq('persona_id', query.personaId)
    .eq('user_id', query.userId);
  if (query.before !== null) request = request.lt('version', query.before);
  const { data, error } = await request.order('version', { ascending: false }).limit(query.limit + 1);
  if (error) throw new PersonalityStoreError('storage', `personality version list failed: ${error.message}`);
  const parsed = z.array(VersionRowSchema).safeParse(data);
  if (!parsed.success) throw new PersonalityStoreError('storage', 'personality version list returned an unexpected shape');
  const versions: PersonaPersonalityVersion[] = [];
  for (const row of parsed.data.slice(0, query.limit)) {
    versions.push(versionFromRow(row, await loadVersionObject(query.userId, query.personaId, row.version)));
  }
  const oldest = versions.at(-1);
  return { versions, nextBefore: parsed.data.length > query.limit && oldest !== undefined ? oldest.version : null };
}

export async function loadPersonaPersonalityVersion(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  version: number,
): Promise<PersonaPersonalityVersion> {
  const { data, error } = await supabase
    .from('persona_personality_versions')
    .select('version, author, reason, evidence_post_ids, restored_from, write_id, created_at')
    .eq('persona_id', personaId)
    .eq('user_id', userId)
    .eq('version', version)
    .maybeSingle();
  if (error) throw new PersonalityStoreError('storage', `personality version lookup failed: ${error.message}`);
  if (data === null) throw new PersonalityStoreError('version_not_found', 'personality version not found');
  const row = VersionRowSchema.safeParse(data);
  if (!row.success) throw new PersonalityStoreError('storage', 'personality version returned an unexpected shape');
  return versionFromRow(row.data, await loadVersionObject(userId, personaId, version));
}

export interface SavePersonalityInput {
  supabase: SupabaseClient;
  userId: string;
  personaId: string;
  markdown: string;
  author: PersonaPersonalityAuthor;
  reason: string | null;
  evidencePostIds: string[] | null;
  restoredFrom: number | null;
  writeId: string;
  expectedVersion?: number | null;
}

async function loadExistingWrite(supabase: SupabaseClient, userId: string, personaId: string, writeId: string): Promise<SavedPersonality | null> {
  const existingWrite = await supabase
    .from('persona_personality_versions')
    .select('version, created_at')
    .eq('persona_id', personaId)
    .eq('write_id', writeId)
    .maybeSingle();
  if (existingWrite.error) throw new PersonalityStoreError('storage', `personality write lookup failed: ${existingWrite.error.message}`);
  if (existingWrite.data === null) return null;
  const existing = z.object({ version: z.number().int().positive(), created_at: z.string() }).safeParse(existingWrite.data);
  if (!existing.success) throw new PersonalityStoreError('storage', 'personality write lookup returned an unexpected shape');
  return {
    markdown: await loadVersionObject(userId, personaId, existing.data.version),
    version: existing.data.version,
    updatedAt: existing.data.created_at,
  };
}

async function uploadVersionObject(versionKey: string, bytes: Uint8Array, currentVersion: number | null): Promise<void> {
  try {
    await putR2ObjectIfAbsent(versionKey, bytes, CONTENT_TYPE);
  } catch (error) {
    if (error instanceof R2PreconditionFailedError) {
      throw new PersonalityStoreError('conflict', 'the personality version already exists', currentVersion);
    }
    throw new PersonalityStoreError('storage', error instanceof Error ? error.message : 'personality version upload failed');
  }
}

async function uploadCurrentObject(input: SavePersonalityInput, currentKey: string, versionKey: string, bytes: Uint8Array, etag: string | null): Promise<void> {
  try {
    await putR2ObjectIfMatch(currentKey, bytes, CONTENT_TYPE, etag);
  } catch (error) {
    await deleteR2Object(versionKey).catch(() => undefined);
    if (error instanceof R2PreconditionFailedError) {
      const fresh = await readPersonaRow(input.supabase, input.userId, input.personaId).catch(() => null);
      throw new PersonalityStoreError('conflict', 'the personality changed since it was read', fresh?.personality_version ?? null);
    }
    throw new PersonalityStoreError('storage', error instanceof Error ? error.message : 'personality upload failed');
  }
}

async function persistSavedVersion(input: SavePersonalityInput, nextVersion: number, versionKey: string): Promise<string> {
  const savedAt = new Date().toISOString();
  const { error: insertError } = await input.supabase.from('persona_personality_versions').insert({
    persona_id: input.personaId,
    user_id: input.userId,
    version: nextVersion,
    author: input.author,
    reason: input.reason,
    evidence_post_ids: input.evidencePostIds,
    restored_from: input.restoredFrom,
    write_id: input.writeId,
    created_at: savedAt,
  });
  if (insertError) {
    await deleteR2Object(versionKey).catch(() => undefined);
    throw new PersonalityStoreError('storage', `personality version metadata failed: ${insertError.message}`);
  }
  const { error: updateError } = await input.supabase
    .from('personas')
    .update({ personality_version: nextVersion, personality_updated_at: savedAt })
    .eq('id', input.personaId)
    .eq('user_id', input.userId);
  if (updateError) throw new PersonalityStoreError('storage', `personality pointer failed: ${updateError.message}`);
  return savedAt;
}

export async function savePersonaPersonality(input: SavePersonalityInput): Promise<SavedPersonality> {
  const { supabase, userId, personaId, markdown, reason, evidencePostIds, restoredFrom, writeId } = input;
  if (markdown.trim() === '') throw new PersonalityStoreError('invalid', 'markdown: personality cannot be empty');
  const row = await readPersonaRow(supabase, userId, personaId);
  if (row === null) throw new PersonalityStoreError('not_found', 'persona not found');
  const persona = await importLegacyIfNeeded(supabase, userId, personaId, row);

  const existing = await loadExistingWrite(supabase, userId, personaId, writeId);
  if (existing !== null) return existing;

  if (restoredFrom !== null) {
    const target = await loadPersonaPersonalityVersion(supabase, userId, personaId, restoredFrom);
    if (target.markdown !== markdown) throw new PersonalityStoreError('invalid', 'rollback markdown does not match the target version');
  }

  const currentKey = personalityMarkdownKey(userId, personaId);
  const currentObject = await getR2ObjectText(currentKey);
  if (persona.personality_version !== null && currentObject === null) {
    throw new PersonalityStoreError('storage', 'the current personality.md object is missing');
  }
  if (input.expectedVersion !== undefined && input.expectedVersion !== persona.personality_version) {
    throw new PersonalityStoreError('conflict', 'the personality changed since it was read', persona.personality_version);
  }
  const currentMarkdown = currentObject?.text ?? renderPersonaPersonalityMarkdown(null);
  if (
    persona.personality_version !== null &&
    currentObject !== null &&
    currentMarkdown === markdown &&
    reason === null &&
    restoredFrom === null &&
    evidencePostIds === null
  ) {
    return { markdown, version: persona.personality_version, updatedAt: persona.personality_updated_at ?? new Date().toISOString() };
  }

  const nextVersion = (persona.personality_version ?? 0) + 1;
  const bytes = new TextEncoder().encode(markdown);
  const versionKey = personalityVersionKey(userId, personaId, nextVersion);
  await uploadVersionObject(versionKey, bytes, persona.personality_version);
  await uploadCurrentObject(input, currentKey, versionKey, bytes, currentObject?.etag ?? null);

  const savedAt = await persistSavedVersion(input, nextVersion, versionKey);

  return { markdown, version: nextVersion, updatedAt: savedAt };
}

export async function writePersonalityTestSummary(
  userId: string,
  personaId: string,
  date: string,
  variable: string,
  testId: string,
  markdown: string,
): Promise<string> {
  const key = personalityTestSummaryKey(userId, personaId, date, variable, testId);
  try {
    await putR2ObjectIfAbsent(key, new TextEncoder().encode(markdown), CONTENT_TYPE);
  } catch (error) {
    if (!(error instanceof R2PreconditionFailedError)) {
      throw new PersonalityStoreError('storage', error instanceof Error ? error.message : 'test summary upload failed');
    }
  }
  return key;
}
