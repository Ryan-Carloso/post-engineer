import 'server-only';

import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/api-error';
import { ERROR_CODES } from '@/lib/error-codes';
import { logger } from '@/lib/logger';
import {
  PersonaBibleAuthorSchema,
  PersonaBibleVersionOriginSchema,
  parsePersonaBibleValue,
  type PersonaBible,
  type PersonaBibleAuthor,
  type PersonaBibleVersion,
  type PersonaBibleVersionOrigin,
} from '@/lib/contracts/persona-bible';
import { personaNotFound } from '@/lib/persona-route-auth';
import { createSupabaseServiceClient } from '@/lib/supabase/service';

const SavedRowsSchema = z
  .array(z.object({ version: z.number().int().positive().nullable(), bible_updated_at: z.string().nullable() }))
  .length(1);

const VersionRowSchema = z.object({
  version: z.number().int().positive(),
  author: PersonaBibleAuthorSchema,
  origin: PersonaBibleVersionOriginSchema,
  proposal_id: z.string().nullable(),
  reason: z.string().nullable(),
  evidence_post_ids: z.array(z.string()).nullable(),
  restored_from: z.number().int().positive().nullable(),
  created_at: z.string(),
  bible: z.unknown(),
});

const VERSION_COLUMNS = 'version, author, origin, proposal_id, reason, evidence_post_ids, restored_from, created_at, bible';

const LEGACY_APPROVED_SUFFIX = ', approved by owner';

export interface PersonaBibleSave {
  personaId: string;
  userId: string;
  bible: PersonaBible | null;
  author: PersonaBibleAuthor;
  reason: string | null;
  restoredFrom: number | null;
  origin: PersonaBibleVersionOrigin;
  proposalId: string | null;
}

export interface SavedPersonaBible {
  version: number | null;
  bibleUpdatedAt: string | null;
}

export async function savePersonaBibleVersion(save: PersonaBibleSave, route: string): Promise<SavedPersonaBible | NextResponse> {
  const { data, error } = await createSupabaseServiceClient().rpc('save_persona_bible', {
    p_persona_id: save.personaId,
    p_user_id: save.userId,
    p_bible: save.bible,
    p_author: save.author,
    p_reason: save.reason,
    p_evidence_post_ids: null,
    p_restored_from: save.restoredFrom,
    p_origin: save.origin,
    p_proposal_id: save.proposalId,
  });
  if (error?.code === 'PT404') return personaNotFound(route);
  if (error) {
    logger.error('[persona-bible] save failed', { persona_id: save.personaId, code: error.code });
    return apiErrorResponse(500, 'Failed to save the persona bible.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  const rows = SavedRowsSchema.safeParse(data);
  if (!rows.success) {
    logger.error('[persona-bible] save returned an unexpected shape', { persona_id: save.personaId });
    return apiErrorResponse(500, 'Failed to save the persona bible.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  const [row] = rows.data;
  return { version: row.version, bibleUpdatedAt: row.bible_updated_at };
}

function toVersion(raw: unknown, personaId: string, route: string): PersonaBibleVersion | NextResponse {
  const row = VersionRowSchema.safeParse(raw);
  const bible = row.success ? parsePersonaBibleValue(row.data.bible, 'bible') : null;
  if (!row.success || bible === null || !bible.ok) {
    logger.error('[persona-bible] stored version failed validation', { persona_id: personaId });
    return apiErrorResponse(500, 'A stored persona bible version is invalid.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  const reason =
    row.data.origin === 'proposal_owner' && row.data.reason !== null && row.data.reason.endsWith(LEGACY_APPROVED_SUFFIX)
      ? row.data.reason.slice(0, -LEGACY_APPROVED_SUFFIX.length)
      : row.data.reason;
  return {
    version: row.data.version,
    author: row.data.author,
    origin: row.data.origin,
    proposalId: row.data.proposal_id,
    reason,
    evidencePostIds: row.data.evidence_post_ids,
    restoredFrom: row.data.restored_from,
    createdAt: row.data.created_at,
    bible: bible.value,
  };
}

export interface VersionPageQuery {
  personaId: string;
  userId: string;
  limit: number;
  before: number | null;
}

export interface VersionPage {
  versions: PersonaBibleVersion[];
  nextBefore: number | null;
}

async function personaExists(supabase: SupabaseClient, query: VersionPageQuery, route: string): Promise<boolean | NextResponse> {
  const { data, error } = await supabase
    .from('personas')
    .select('id')
    .eq('id', query.personaId)
    .eq('user_id', query.userId)
    .maybeSingle();
  if (error) {
    logger.error('[persona-bible] persona lookup failed', { persona_id: query.personaId, code: error.code });
    return apiErrorResponse(500, 'Failed to load persona.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  return data !== null;
}

export async function listPersonaBibleVersions(
  supabase: SupabaseClient,
  query: VersionPageQuery,
  route: string,
): Promise<VersionPage | NextResponse> {
  let request = supabase
    .from('persona_bible_versions')
    .select(VERSION_COLUMNS)
    .eq('persona_id', query.personaId)
    .eq('user_id', query.userId);
  if (query.before !== null) request = request.lt('version', query.before);
  const { data, error } = await request.order('version', { ascending: false }).limit(query.limit + 1);
  if (error) {
    logger.error('[persona-bible] version list failed', { persona_id: query.personaId, code: error.code });
    return apiErrorResponse(500, 'Failed to load the persona bible history.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  if (data.length === 0) {
    const exists = await personaExists(supabase, query, route);
    if (exists instanceof NextResponse) return exists;
    if (!exists) return personaNotFound(route);
  }
  const versions: PersonaBibleVersion[] = [];
  for (const raw of data.slice(0, query.limit)) {
    const version = toVersion(raw, query.personaId, route);
    if (version instanceof NextResponse) return version;
    versions.push(version);
  }
  const oldestReturned = versions.at(-1);
  const nextBefore = data.length > query.limit && oldestReturned !== undefined ? oldestReturned.version : null;
  return { versions, nextBefore };
}

export async function loadPersonaBibleVersion(
  userId: string,
  personaId: string,
  version: number,
  route: string,
): Promise<PersonaBibleVersion | NextResponse> {
  const { data, error } = await createSupabaseServiceClient()
    .from('persona_bible_versions')
    .select(VERSION_COLUMNS)
    .eq('persona_id', personaId)
    .eq('user_id', userId)
    .eq('version', version)
    .maybeSingle();
  if (error) {
    logger.error('[persona-bible] version lookup failed', { persona_id: personaId, code: error.code });
    return apiErrorResponse(500, 'Failed to load the persona bible version.', { route, code: ERROR_CODES.INTERNAL_ERROR });
  }
  if (data === null) {
    return apiErrorResponse(404, 'This persona has no bible version with that number.', {
      route,
      code: ERROR_CODES.PERSONA_BIBLE_VERSION_NOT_FOUND,
      field: 'version',
    });
  }
  return toVersion(data, personaId, route);
}
