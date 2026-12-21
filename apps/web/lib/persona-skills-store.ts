import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  PERSONA_SKILLS_MAX_PER_PERSONA,
  PersonaSkillSlugSchema,
  parsePersonaSkillMarkdown,
  renderPersonaSkillMarkdown,
  type PersonaSkill,
  type PersonaSkillSummary,
  type PersonaSkillValue,
} from '@/lib/contracts/persona-skills';
import {
  deleteR2Object,
  getR2ObjectText,
  putR2ObjectIfAbsent,
  putR2ObjectIfMatch,
  R2PreconditionFailedError,
} from '@/lib/storage/r2-objects';

const CONTENT_TYPE = 'text/markdown; charset=utf-8';

const SkillRowSchema = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  version: z.number().int().positive(),
  updated_at: z.string(),
});

type SkillRow = z.infer<typeof SkillRowSchema>;

const ImportRowSchema = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  body: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type PersonaSkillStoreErrorCode = 'not_found' | 'slug_taken' | 'limit' | 'conflict' | 'invalid' | 'storage';

export class PersonaSkillStoreError extends Error {
  constructor(readonly code: PersonaSkillStoreErrorCode, message: string) {
    super(message);
    this.name = 'PersonaSkillStoreError';
  }
}

export function personaSkillKey(userId: string, personaId: string, slug: string): string {
  return `users/${userId}/personas/${personaId}/skills/${slug}.md`;
}

function collapseHeader(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function summaryFromRow(row: SkillRow): PersonaSkillSummary {
  return { slug: row.slug, name: row.name, description: row.description, version: row.version, updatedAt: row.updated_at };
}

async function personaOwned(supabase: SupabaseClient, userId: string, personaId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('personas')
    .select('id')
    .eq('id', personaId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new PersonaSkillStoreError('storage', `persona lookup failed: ${error.message}`);
  return data !== null;
}

async function readLegacySkillImports(supabase: SupabaseClient, userId: string, personaId: string): Promise<z.infer<typeof ImportRowSchema>[]> {
  const { data, error } = await supabase
    .from('persona_skill_import')
    .select('slug, name, description, body, created_at, updated_at')
    .eq('persona_id', personaId)
    .eq('user_id', userId);
  if (error) throw new PersonaSkillStoreError('storage', `skill import read failed: ${error.message}`);
  const rows = z.array(ImportRowSchema).safeParse(data);
  if (!rows.success) throw new PersonaSkillStoreError('storage', 'skill import returned an unexpected shape');
  return rows.data;
}

function legacySkillValue(row: z.infer<typeof ImportRowSchema>): PersonaSkillValue {
  return {
    name: collapseHeader(row.name).slice(0, 120),
    description: collapseHeader(row.description.length > 0 ? row.description : row.name).slice(0, 500),
    body: row.body,
  };
}

async function importOneSkill(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  row: z.infer<typeof ImportRowSchema>,
): Promise<void> {
  const markdown = renderPersonaSkillMarkdown(legacySkillValue(row));
  const parsed = parsePersonaSkillMarkdown(markdown);
  if (!parsed.ok) throw new PersonaSkillStoreError('storage', `the imported skill ${row.slug} is invalid: ${parsed.error}`);
  try {
    await putR2ObjectIfAbsent(personaSkillKey(userId, personaId, row.slug), new TextEncoder().encode(markdown), CONTENT_TYPE);
  } catch (error) {
    if (!(error instanceof R2PreconditionFailedError)) {
      throw new PersonaSkillStoreError('storage', error instanceof Error ? error.message : 'skill upload failed');
    }
  }
  const inserted = await supabase.from('persona_skills').insert({
    persona_id: personaId,
    user_id: userId,
    slug: row.slug,
    name: parsed.value.name,
    description: parsed.value.description,
    version: 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
  });
  if (inserted.error && inserted.error.code !== '23505') {
    throw new PersonaSkillStoreError('storage', `skill import metadata failed: ${inserted.error.message}`);
  }
}

async function importLegacySkills(supabase: SupabaseClient, userId: string, personaId: string): Promise<void> {
  const rows = await readLegacySkillImports(supabase, userId, personaId);
  if (rows.length === 0) return;
  for (const row of rows) await importOneSkill(supabase, userId, personaId, row);
  const removed = await supabase
    .from('persona_skill_import')
    .delete()
    .eq('persona_id', personaId)
    .eq('user_id', userId);
  if (removed.error) throw new PersonaSkillStoreError('storage', `skill import cleanup failed: ${removed.error.message}`);
}

async function loadOwnedSkills(supabase: SupabaseClient, userId: string, personaId: string): Promise<SkillRow[] | null> {
  if (!(await personaOwned(supabase, userId, personaId))) return null;
  await importLegacySkills(supabase, userId, personaId);
  const { data, error } = await supabase
    .from('persona_skills')
    .select('slug, name, description, version, updated_at')
    .eq('persona_id', personaId)
    .eq('user_id', userId)
    .order('slug', { ascending: true });
  if (error) throw new PersonaSkillStoreError('storage', `skill list failed: ${error.message}`);
  const parsed = z.array(SkillRowSchema).safeParse(data);
  if (!parsed.success) throw new PersonaSkillStoreError('storage', 'skill list returned an unexpected shape');
  return parsed.data;
}

export async function listPersonaSkills(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
): Promise<PersonaSkillSummary[] | null> {
  const rows = await loadOwnedSkills(supabase, userId, personaId);
  return rows === null ? null : rows.map(summaryFromRow);
}

async function loadSkillMarkdown(userId: string, personaId: string, slug: string): Promise<string> {
  const object = await getR2ObjectText(personaSkillKey(userId, personaId, slug));
  if (object === null) throw new PersonaSkillStoreError('storage', `the skill ${slug} object is missing`);
  return object.text;
}

function skillFromRow(row: SkillRow, markdown: string): PersonaSkill {
  return { ...summaryFromRow(row), markdown };
}

export async function getPersonaSkill(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  slug: string,
): Promise<PersonaSkill | null> {
  if (!(await personaOwned(supabase, userId, personaId))) return null;
  await importLegacySkills(supabase, userId, personaId);
  const { data, error } = await supabase
    .from('persona_skills')
    .select('slug, name, description, version, updated_at')
    .eq('persona_id', personaId)
    .eq('user_id', userId)
    .eq('slug', slug)
    .maybeSingle();
  if (error) throw new PersonaSkillStoreError('storage', `skill lookup failed: ${error.message}`);
  if (data === null) throw new PersonaSkillStoreError('not_found', `skill ${slug} not found`);
  const row = SkillRowSchema.safeParse(data);
  if (!row.success) throw new PersonaSkillStoreError('storage', 'skill lookup returned an unexpected shape');
  return skillFromRow(row.data, await loadSkillMarkdown(userId, personaId, slug));
}

export async function createPersonaSkill(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  slug: string,
  markdown: string,
): Promise<PersonaSkill> {
  const parsed = parsePersonaSkillMarkdown(markdown);
  if (!parsed.ok) throw new PersonaSkillStoreError('invalid', parsed.error);
  if (!PersonaSkillSlugSchema.safeParse(slug).success) {
    throw new PersonaSkillStoreError('invalid', 'slug: lowercase letters, digits and hyphens, up to 64 characters');
  }
  const rows = await loadOwnedSkills(supabase, userId, personaId);
  if (rows === null) throw new PersonaSkillStoreError('not_found', 'persona not found');
  if (rows.some((row) => row.slug === slug)) throw new PersonaSkillStoreError('slug_taken', `skill ${slug} already exists`);
  if (rows.length >= PERSONA_SKILLS_MAX_PER_PERSONA) {
    throw new PersonaSkillStoreError('limit', `a persona keeps at most ${PERSONA_SKILLS_MAX_PER_PERSONA} skills`);
  }
  const normalized = renderPersonaSkillMarkdown(parsed.value);
  try {
    await putR2ObjectIfAbsent(personaSkillKey(userId, personaId, slug), new TextEncoder().encode(normalized), CONTENT_TYPE);
  } catch (error) {
    if (error instanceof R2PreconditionFailedError) throw new PersonaSkillStoreError('slug_taken', `skill ${slug} already exists`);
    throw new PersonaSkillStoreError('storage', error instanceof Error ? error.message : 'skill upload failed');
  }
  const savedAt = new Date().toISOString();
  const { data, error } = await supabase
    .from('persona_skills')
    .insert({
      persona_id: personaId,
      user_id: userId,
      slug,
      name: parsed.value.name,
      description: parsed.value.description,
      version: 1,
      created_at: savedAt,
      updated_at: savedAt,
    })
    .select('slug, name, description, version, updated_at')
    .single();
  if (error !== null) {
    await deleteR2Object(personaSkillKey(userId, personaId, slug)).catch(() => undefined);
    if (error.code === '23505') throw new PersonaSkillStoreError('slug_taken', `skill ${slug} already exists`);
    throw new PersonaSkillStoreError('storage', `skill insert failed: ${error.message}`);
  }
  const row = SkillRowSchema.safeParse(data);
  if (!row.success) throw new PersonaSkillStoreError('storage', 'skill insert returned an unexpected shape');
  return skillFromRow(row.data, normalized);
}

export async function updatePersonaSkill(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  slug: string,
  markdown: string,
): Promise<PersonaSkill> {
  const parsed = parsePersonaSkillMarkdown(markdown);
  if (!parsed.ok) throw new PersonaSkillStoreError('invalid', parsed.error);
  if (!(await personaOwned(supabase, userId, personaId))) throw new PersonaSkillStoreError('not_found', 'persona not found');
  await importLegacySkills(supabase, userId, personaId);
  const { data, error } = await supabase
    .from('persona_skills')
    .select('slug, name, description, version, updated_at')
    .eq('persona_id', personaId)
    .eq('user_id', userId)
    .eq('slug', slug)
    .maybeSingle();
  if (error) throw new PersonaSkillStoreError('storage', `skill lookup failed: ${error.message}`);
  if (data === null) throw new PersonaSkillStoreError('not_found', `skill ${slug} not found`);
  const row = SkillRowSchema.safeParse(data);
  if (!row.success) throw new PersonaSkillStoreError('storage', 'skill lookup returned an unexpected shape');
  const key = personaSkillKey(userId, personaId, slug);
  const current = await getR2ObjectText(key);
  if (current === null) throw new PersonaSkillStoreError('storage', `the skill ${slug} object is missing`);
  const normalized = renderPersonaSkillMarkdown(parsed.value);
  try {
    await putR2ObjectIfMatch(key, new TextEncoder().encode(normalized), CONTENT_TYPE, current.etag);
  } catch (error) {
    if (error instanceof R2PreconditionFailedError) {
      throw new PersonaSkillStoreError('conflict', 'the skill changed since it was read');
    }
    throw new PersonaSkillStoreError('storage', error instanceof Error ? error.message : 'skill upload failed');
  }
  const savedAt = new Date().toISOString();
  const updated = await supabase
    .from('persona_skills')
    .update({
      name: parsed.value.name,
      description: parsed.value.description,
      version: row.data.version + 1,
      updated_at: savedAt,
    })
    .eq('persona_id', personaId)
    .eq('user_id', userId)
    .eq('slug', slug)
    .eq('version', row.data.version)
    .select('slug, name, description, version, updated_at')
    .maybeSingle();
  if (updated.error) throw new PersonaSkillStoreError('storage', `skill update failed: ${updated.error.message}`);
  if (updated.data === null) throw new PersonaSkillStoreError('conflict', 'the skill changed since it was read');
  const updatedRow = SkillRowSchema.safeParse(updated.data);
  if (!updatedRow.success) throw new PersonaSkillStoreError('storage', 'skill update returned an unexpected shape');
  return skillFromRow(updatedRow.data, normalized);
}
