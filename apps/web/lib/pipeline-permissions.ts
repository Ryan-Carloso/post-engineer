import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApprovalMode } from '@/lib/api-keys';
import { logger } from '@/lib/logger';
import {
  DEFAULT_PERSONA_SCOPES,
  LEGACY_APPROVAL_SCOPES,
  PIPELINE_SCOPES,
  isPipelineScope,
  type PipelineScope,
} from '@/lib/pipeline-contract';

export interface PersonaGrant {
  personaId: string;
  scopes: PipelineScope[];
}

export interface PermissionRow {
  api_key_id: string;
  persona_id: string;
  scopes: unknown;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPersonaUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function normalizeScopes(values: readonly string[]): PipelineScope[] {
  const scopes: PipelineScope[] = [];
  for (const value of PIPELINE_SCOPES) {
    if (values.includes(value)) scopes.push(value);
  }
  return scopes;
}

export function scopesForApprovalMode(mode: ApprovalMode): PipelineScope[] {
  return mode === 'yolo' ? [...PIPELINE_SCOPES] : [...LEGACY_APPROVAL_SCOPES];
}

export function approvalModeForGrants(grants: readonly PersonaGrant[]): ApprovalMode {
  if (grants.length === 0) return 'approval';
  const publishes = grants.every((grant) => grant.scopes.includes('publish'));
  return publishes ? 'yolo' : 'approval';
}

export function defaultGrant(personaId: string): PersonaGrant {
  return { personaId, scopes: [...DEFAULT_PERSONA_SCOPES] };
}

export function grantIsAutomatic(scopes: readonly string[]): boolean {
  return scopes.includes('approve') || scopes.includes('publish');
}

export type GrantParse =
  | { ok: true; grants: PersonaGrant[] }
  | { ok: false; error: string };

export function parsePersonaGrants(value: unknown): GrantParse {
  if (!Array.isArray(value)) return { ok: false, error: 'personas must be an array of persona grants.' };
  const grants: PersonaGrant[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      return { ok: false, error: 'Each persona grant must be an object.' };
    }
    const record = item as Record<string, unknown>;
    if (typeof record.personaId !== 'string' || !isPersonaUuid(record.personaId)) {
      return { ok: false, error: 'personaId must be a persona id.' };
    }
    if (seen.has(record.personaId)) return { ok: false, error: 'personaId is repeated.' };
    seen.add(record.personaId);
    if (!Array.isArray(record.scopes)) return { ok: false, error: 'scopes must be an array.' };
    const raw: string[] = [];
    for (const scope of record.scopes) {
      if (!isPipelineScope(scope)) return { ok: false, error: 'scopes contain an unknown permission.' };
      raw.push(scope);
    }
    grants.push({ personaId: record.personaId, scopes: normalizeScopes(raw) });
  }
  return { ok: true, grants };
}

export function grantsFromRows(rows: readonly PermissionRow[]): Map<string, PersonaGrant[]> {
  const byKey = new Map<string, PersonaGrant[]>();
  for (const row of rows) {
    const scopes = Array.isArray(row.scopes) ? normalizeScopes(row.scopes.filter((scope): scope is string => typeof scope === 'string')) : [];
    const list = byKey.get(row.api_key_id) ?? [];
    list.push({ personaId: row.persona_id, scopes });
    byKey.set(row.api_key_id, list);
  }
  return byKey;
}

export function missingScope(grants: readonly PersonaGrant[] | null, personaId: string, scope: PipelineScope): boolean {
  if (grants === null) return false;
  const grant = grants.find((item) => item.personaId === personaId);
  if (grant === undefined) return true;
  return !grant.scopes.includes(scope);
}

export async function loadKeyGrants(
  supabase: SupabaseClient,
  keyId: string,
): Promise<{ grants: PersonaGrant[] | null; error: unknown }> {
  const { data, error } = await supabase
    .from('api_key_persona_permissions')
    .select('api_key_id, persona_id, scopes')
    .eq('api_key_id', keyId);
  if (error) return { grants: null, error };
  const rows = (data ?? []) as PermissionRow[];
  if (rows.length === 0) return { grants: null, error: null };
  return { grants: grantsFromRows(rows).get(keyId) ?? [], error: null };
}

export async function replaceKeyGrants(
  supabase: SupabaseClient,
  keyId: string,
  grants: readonly PersonaGrant[],
): Promise<unknown> {
  const removed = await supabase.from('api_key_persona_permissions').delete().eq('api_key_id', keyId);
  if (removed.error) {
    logger.error('[api-key-permissions] delete failed', removed.error);
    return removed.error;
  }
  if (grants.length === 0) return null;
  const inserted = await supabase.from('api_key_persona_permissions').insert(
    grants.map((grant) => ({
      api_key_id: keyId,
      persona_id: grant.personaId,
      scopes: grant.scopes,
    })),
  );
  if (inserted.error) logger.error('[api-key-permissions] insert failed', inserted.error);
  return inserted.error;
}
