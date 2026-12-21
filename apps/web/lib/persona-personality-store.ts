import 'server-only';

import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  PERSONA_LEARNINGS_MAX_BYTES,
  PERSONA_LEARNINGS_MAX_ITEMS,
  PERSONA_LEARNING_ITEM_MAX_LENGTH,
  PERSONA_PERSONALITY_AUTHORS,
  PERSONA_PERSONALITY_REASON_MAX_LENGTH,
  applyPersonalityChanges,
  parsePersonaPersonalityValue,
  type PersonaPersonality,
  type PersonaPersonalityAuthor,
  type PersonaPersonalityVersion,
} from '@/lib/contracts/persona-personality';
import { parsePersonaPersonalityMarkdown, renderPersonaPersonalityMarkdown } from '@/lib/contracts/persona-personality-markdown';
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

function collapseLearningText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function learningsWithinCaps(learnings: readonly string[]): boolean {
  if (learnings.length > PERSONA_LEARNINGS_MAX_ITEMS) return false;
  return new TextEncoder().encode(learnings.join('\n')).length <= PERSONA_LEARNINGS_MAX_BYTES;
}

function dedupeLearnings(learnings: readonly string[]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const raw of learnings) {
    const item = raw.trim();
    if (item === '') continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(item);
  }
  return kept;
}

function learningIsPinned(item: string): boolean {
  return item.includes('[pinned]');
}

function learningHasEvidence(item: string): boolean {
  return /\bA\/B test\b/i.test(item) || /experiment:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(item);
}

function trimLearnings(learnings: readonly string[], keepPinned: boolean): string[] {
  const result = [...learnings];
  while (!learningsWithinCaps(result)) {
    let index = result.findIndex((item) => !learningIsPinned(item));
    if (index === -1) {
      if (keepPinned) break;
      index = 0;
    }
    result.splice(index, 1);
  }
  return result;
}

function fitImportedLearnings(learnings: readonly string[]): string[] {
  return trimLearnings(dedupeLearnings(learnings), false);
}

function consolidateLearnings(learnings: readonly string[]): string[] {
  const candidates = dedupeLearnings(learnings).filter((item) => learningIsPinned(item) || learningHasEvidence(item));
  return trimLearnings(candidates, true);
}

function withLearnings(personality: PersonaPersonality | null, learnings: readonly string[]): PersonaPersonality | null {
  if (learnings.length === 0) {
    if (personality === null) return null;
    return applyPersonalityChanges(personality, { learnings: null });
  }
  return applyPersonalityChanges(personality, { learnings: [...learnings] });
}

function personalityMarkdownWith(personality: PersonaPersonality | null, learnings: readonly string[]): string {
  return renderPersonaPersonalityMarkdown(withLearnings(personality, learnings));
}

function personalityFromMarkdown(markdown: string): PersonaPersonality | null {
  const parsed = parsePersonaPersonalityMarkdown(markdown);
  if (!parsed.ok) throw new PersonalityStoreError('storage', `the stored personality is invalid: ${parsed.error}`);
  return parsed.value;
}

const LearningImportRowSchema = z.object({
  content: z.string().min(1),
  pinned: z.boolean(),
  created_at: z.string(),
});

function importedLearningItem(row: z.infer<typeof LearningImportRowSchema>): string {
  const date = row.created_at.slice(0, 10);
  return `[${date}]${row.pinned ? ' [pinned]' : ''} ${collapseLearningText(row.content)}`;
}

interface ImportedVersion {
  version: number;
  markdown: string;
  author: PersonaPersonalityAuthor;
  reason: string | null;
  evidencePostIds: string[] | null;
  restoredFrom: number | null;
  createdAt: string;
  writeId: string;
}

const ImportedVersionRowSchema = z.object({
  version: z.number().int().positive(),
  bible: z.unknown(),
  author: z.enum(PERSONA_PERSONALITY_AUTHORS),
  reason: z.string().nullable(),
  evidence_post_ids: z.array(z.string()).nullable(),
  restored_from: z.number().int().positive().nullable(),
  created_at: z.string(),
});

async function readImportDocuments(supabase: SupabaseClient, userId: string, personaId: string) {
  const [currentImport, versionsImport, learningImport] = await Promise.all([
    supabase.from('persona_personality_import').select('bible, bible_updated_at').eq('persona_id', personaId).eq('user_id', userId).maybeSingle(),
    supabase.from('persona_personality_import_versions').select('version, bible, author, reason, evidence_post_ids, restored_from, created_at').eq('persona_id', personaId).eq('user_id', userId).order('version', { ascending: true }),
    supabase.from('persona_learning_import').select('content, pinned, created_at').eq('persona_id', personaId).eq('user_id', userId).order('created_at', { ascending: true }),
  ]);
  if (currentImport.error) throw new PersonalityStoreError('storage', `personality import read failed: ${currentImport.error.message}`);
  if (versionsImport.error) throw new PersonalityStoreError('storage', `personality import history read failed: ${versionsImport.error.message}`);
  if (learningImport.error) throw new PersonalityStoreError('storage', `learning import read failed: ${learningImport.error.message}`);
  const parsedLearning = z.array(LearningImportRowSchema).safeParse(learningImport.data);
  if (!parsedLearning.success) throw new PersonalityStoreError('storage', 'learning import returned an unexpected shape');
  return {
    currentImportData: currentImport.data,
    versionRows: Array.isArray(versionsImport.data) ? versionsImport.data : [],
    learningRows: parsedLearning.data,
  };
}

function parseImportedVersion(raw: unknown): ImportedVersion | null {
  const parsed = ImportedVersionRowSchema.safeParse(raw);
  if (!parsed.success) return null;
  const parsedBible = parsePersonaPersonalityValue(parsed.data.bible, 'personality');
  if (!parsedBible.ok) return null;
  return {
    version: parsed.data.version,
    markdown: renderPersonaPersonalityMarkdown(parsedBible.value),
    author: parsed.data.author,
    reason: parsed.data.reason,
    evidencePostIds: parsed.data.evidence_post_ids,
    restoredFrom: parsed.data.restored_from,
    createdAt: parsed.data.created_at,
    writeId: randomUUID(),
  };
}

function parseImportedVersions(rows: readonly unknown[]): ImportedVersion[] {
  return rows.flatMap((raw) => {
    const item = parseImportedVersion(raw);
    return item === null ? [] : [item];
  });
}

function legacyCurrentMarkdown(
  currentImportData: Awaited<ReturnType<typeof readImportDocuments>>['currentImportData'],
  learningRows: readonly z.infer<typeof LearningImportRowSchema>[],
): string {
  const currentBible = currentImportData === null ? null : currentImportData.bible;
  const parsedCurrent = currentBible === null || currentBible === undefined ? null : parsePersonaPersonalityValue(currentBible, 'personality');
  const importedLearnings = learningRows.map(importedLearningItem);
  const currentPersonality = parsedCurrent?.ok ? parsedCurrent.value : null;
  const currentLearnings = currentPersonality !== null && currentPersonality.learnings !== undefined ? [...currentPersonality.learnings] : [];
  const mergedLearnings = importedLearnings.length === 0 ? currentLearnings : fitImportedLearnings([...currentLearnings, ...importedLearnings]);
  return renderPersonaPersonalityMarkdown(withLearnings(currentPersonality, mergedLearnings));
}

function ensureImportedVersions(
  imported: ImportedVersion[],
  currentMarkdown: string,
  persona: z.infer<typeof PersonaRowSchema>,
): { imported: ImportedVersion[]; latestVersion: number; finalMarkdown: string } {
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
  return { imported, latestVersion, finalMarkdown: currentMarkdown };
}

async function writeImportedVersions(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  imported: readonly ImportedVersion[],
): Promise<void> {
  for (const item of imported) {
    const versionKey = personalityVersionKey(userId, personaId, item.version);
    const versionObject = await getR2ObjectText(versionKey);
    if (versionObject === null) {
      await putR2ObjectIfAbsent(versionKey, new TextEncoder().encode(item.markdown), CONTENT_TYPE);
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

async function finalizePersonalityImport(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  latestVersion: number,
  finalMarkdown: string,
): Promise<string> {
  const currentKey = personalityMarkdownKey(userId, personaId);
  const currentObject = await getR2ObjectText(currentKey);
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
  await supabase.from('persona_learning_import').delete().eq('persona_id', personaId).eq('user_id', userId);
  return savedAt;
}

async function importLegacyIfNeeded(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  persona: z.infer<typeof PersonaRowSchema>,
): Promise<z.infer<typeof PersonaRowSchema>> {
  const documents = await readImportDocuments(supabase, userId, personaId);
  if (documents.versionRows.length === 0 && documents.currentImportData === null && documents.learningRows.length === 0) return persona;
  const imported = parseImportedVersions(documents.versionRows);
  const currentMarkdown = legacyCurrentMarkdown(documents.currentImportData, documents.learningRows);
  const state = ensureImportedVersions(imported, currentMarkdown, persona);
  await writeImportedVersions(supabase, userId, personaId, state.imported);
  const savedAt = await finalizePersonalityImport(supabase, userId, personaId, state.latestVersion, state.finalMarkdown);
  return { ...persona, personality_version: state.latestVersion, personality_updated_at: savedAt };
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

async function findExistingWrite(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  writeId: string,
): Promise<SavedPersonality | null> {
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

async function ensureRollbackTarget(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  restoredFrom: number | null,
  markdown: string,
): Promise<void> {
  if (restoredFrom === null) return;
  const target = await loadPersonaPersonalityVersion(supabase, userId, personaId, restoredFrom);
  if (target.markdown !== markdown) throw new PersonalityStoreError('invalid', 'rollback markdown does not match the target version');
}

async function writePersonalityObjects(input: {
  supabase: SupabaseClient;
  userId: string;
  personaId: string;
  markdown: string;
  nextVersion: number;
  currentKey: string;
  currentObject: Awaited<ReturnType<typeof getR2ObjectText>>;
  priorVersion: number | null;
}): Promise<string> {
  const bytes = new TextEncoder().encode(input.markdown);
  const versionKey = personalityVersionKey(input.userId, input.personaId, input.nextVersion);
  try {
    await putR2ObjectIfAbsent(versionKey, bytes, CONTENT_TYPE);
  } catch (error) {
    if (error instanceof R2PreconditionFailedError) {
      throw new PersonalityStoreError('conflict', 'the personality version already exists', input.priorVersion);
    }
    throw new PersonalityStoreError('storage', error instanceof Error ? error.message : 'personality version upload failed');
  }
  try {
    await putR2ObjectIfMatch(input.currentKey, bytes, CONTENT_TYPE, input.currentObject?.etag ?? null);
  } catch (error) {
    await deleteR2Object(versionKey).catch(() => undefined);
    if (error instanceof R2PreconditionFailedError) {
      const fresh = await readPersonaRow(input.supabase, input.userId, input.personaId).catch(() => null);
      throw new PersonalityStoreError('conflict', 'the personality changed since it was read', fresh?.personality_version ?? null);
    }
    throw new PersonalityStoreError('storage', error instanceof Error ? error.message : 'personality upload failed');
  }
  return versionKey;
}

async function recordPersonalityVersion(
  supabase: SupabaseClient,
  input: SavePersonalityInput,
  nextVersion: number,
  savedAt: string,
  versionKey: string,
): Promise<void> {
  const { error: insertError } = await supabase.from('persona_personality_versions').insert({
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
  const { error: updateError } = await supabase
    .from('personas')
    .update({ personality_version: nextVersion, personality_updated_at: savedAt })
    .eq('id', input.personaId)
    .eq('user_id', input.userId);
  if (updateError) throw new PersonalityStoreError('storage', `personality pointer failed: ${updateError.message}`);
}

function isUnchangedSave(
  personaVersion: number | null,
  currentObject: Awaited<ReturnType<typeof getR2ObjectText>>,
  markdown: string,
  input: SavePersonalityInput,
): personaVersion is number {
  return (
    personaVersion !== null &&
    currentObject !== null &&
    currentObject.text === markdown &&
    input.reason === null &&
    input.restoredFrom === null &&
    input.evidencePostIds === null
  );
}

export async function savePersonaPersonality(input: SavePersonalityInput): Promise<SavedPersonality> {
  const { supabase, userId, personaId, markdown } = input;
  if (markdown.trim() === '') throw new PersonalityStoreError('invalid', 'markdown: personality cannot be empty');
  const row = await readPersonaRow(supabase, userId, personaId);
  if (row === null) throw new PersonalityStoreError('not_found', 'persona not found');
  const persona = await importLegacyIfNeeded(supabase, userId, personaId, row);
  const existing = await findExistingWrite(supabase, userId, personaId, input.writeId);
  if (existing !== null) return existing;
  await ensureRollbackTarget(supabase, userId, personaId, input.restoredFrom, markdown);

  const currentKey = personalityMarkdownKey(userId, personaId);
  const currentObject = await getR2ObjectText(currentKey);
  if (persona.personality_version !== null && currentObject === null) {
    throw new PersonalityStoreError('storage', 'the current personality.md object is missing');
  }
  if (input.expectedVersion !== undefined && input.expectedVersion !== persona.personality_version) {
    throw new PersonalityStoreError('conflict', 'the personality changed since it was read', persona.personality_version);
  }
  if (isUnchangedSave(persona.personality_version, currentObject, markdown, input)) {
    return { markdown, version: persona.personality_version, updatedAt: persona.personality_updated_at ?? new Date().toISOString() };
  }

  const nextVersion = (persona.personality_version ?? 0) + 1;
  const versionKey = await writePersonalityObjects({
    supabase,
    userId,
    personaId,
    markdown,
    nextVersion,
    currentKey,
    currentObject,
    priorVersion: persona.personality_version,
  });
  const savedAt = new Date().toISOString();
  await recordPersonalityVersion(supabase, input, nextVersion, savedAt, versionKey);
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


export type AppendLearningResult =
  | { kind: 'recorded'; consolidationVersion: number | null; version: number }
  | { kind: 'already_recorded' }
  | { kind: 'learnings_full'; consolidationVersion: number | null }
  | { kind: 'persona_not_found' };

export interface AppendLearningInput {
  supabase: SupabaseClient;
  userId: string;
  personaId: string;
  content: string;
  pinned: boolean;
  dedupeKey: string | null;
  reason: string;
  date?: string;
}

export async function appendPersonaLearning(input: AppendLearningInput): Promise<AppendLearningResult> {
  const { supabase, userId, personaId, pinned, dedupeKey } = input;
  const stored = await loadPersonaPersonality(supabase, userId, personaId);
  if (stored === null) return { kind: 'persona_not_found' };
  const personality = personalityFromMarkdown(stored.markdown);
  const existing = personality !== null && personality.learnings !== undefined ? [...personality.learnings] : [];
  if (dedupeKey !== null && existing.some((item) => item.includes(dedupeKey))) return { kind: 'already_recorded' };
  const date = input.date ?? new Date().toISOString().slice(0, 10);
  const text = collapseLearningText(input.content);
  const item = `[${date}]${pinned ? ' [pinned]' : ''} ${text}`;
  if (text === '' || item.length > PERSONA_LEARNING_ITEM_MAX_LENGTH) {
    throw new PersonalityStoreError('invalid', `learnings: an item must be at most ${PERSONA_LEARNING_ITEM_MAX_LENGTH} characters`);
  }
  const reason = input.reason.slice(0, PERSONA_PERSONALITY_REASON_MAX_LENGTH);
  let consolidationVersion: number | null = null;
  let baseLearnings = existing;
  let expectedVersion = stored.version;
  if (!learningsWithinCaps([...existing, item])) {
    const consolidated = consolidateLearnings(existing);
    const changed = consolidated.length !== existing.length || consolidated.some((value, index) => value !== existing[index]);
    if (changed) {
      if (!learningsWithinCaps(consolidated)) {
        return { kind: 'learnings_full', consolidationVersion: null };
      }
      const saved = await savePersonaPersonality({
        supabase,
        userId,
        personaId,
        markdown: personalityMarkdownWith(personality, consolidated),
        author: 'agent',
        reason: 'consolidation',
        evidencePostIds: null,
        restoredFrom: null,
        writeId: randomUUID(),
        expectedVersion: stored.version,
      });
      consolidationVersion = saved.version;
      expectedVersion = saved.version;
      baseLearnings = consolidated;
    }
    if (!learningsWithinCaps([...baseLearnings, item])) {
      return { kind: 'learnings_full', consolidationVersion };
    }
  }
  const nextLearnings = [...baseLearnings, item];
  const saved = await savePersonaPersonality({
    supabase,
    userId,
    personaId,
    markdown: personalityMarkdownWith(personality, nextLearnings),
    author: 'agent',
    reason,
    evidencePostIds: null,
    restoredFrom: null,
    writeId: randomUUID(),
    expectedVersion,
  });
  return { kind: 'recorded', consolidationVersion, version: saved.version };
}
