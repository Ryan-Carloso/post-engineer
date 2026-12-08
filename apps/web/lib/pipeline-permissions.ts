import type { SupabaseClient } from '@supabase/supabase-js';
import type { ApprovalMode } from '@/lib/api-keys';
import { logger } from '@/lib/logger';
import {
  PIPELINE_SCOPES,
  isPipelineScope,
  type PipelineScope,
} from '@/lib/pipeline-contract';

export interface PersonaGrant {
  personaId: string;
  scopes: PipelineScope[];
  requiresApproval: boolean;
}

export interface PermissionRow {
  api_key_id: string;
  persona_id: string;
  scopes: unknown;
  requires_approval: unknown;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function isPersonaUuid(value: string): boolean {
  return isUuid(value);
}

function normalizeScopes(values: readonly string[]): PipelineScope[] {
  const scopes: PipelineScope[] = [];
  for (const value of PIPELINE_SCOPES) {
    if (values.includes(value)) scopes.push(value);
  }
  return scopes;
}

export function approvalModeForGrants(grants: readonly PersonaGrant[]): ApprovalMode {
  if (grants.length === 0) return 'approval';
  return grants.every((grant) => !grant.requiresApproval) ? 'yolo' : 'approval';
}

export function grantIsAutomatic(grant: PersonaGrant): boolean {
  return !grant.requiresApproval;
}

export type GrantParse =
  | { ok: true; grants: PersonaGrant[] }
  | { ok: false; error: string };

function parsePersonaGrant(item: unknown): { ok: true; grant: PersonaGrant } | { ok: false; error: string } {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) {
    return { ok: false, error: 'Each persona grant must be an object.' };
  }
  const record = item as Record<string, unknown>;
  if (typeof record.personaId !== 'string' || !isPersonaUuid(record.personaId)) {
    return { ok: false, error: 'personaId must be a persona id.' };
  }
  if (!Array.isArray(record.scopes)) return { ok: false, error: 'scopes must be an array.' };
  const raw: string[] = [];
  for (const scope of record.scopes) {
    if (!isPipelineScope(scope)) return { ok: false, error: 'scopes contain an unknown permission.' };
    raw.push(scope);
  }
  if (typeof record.requiresApproval !== 'boolean') {
    return { ok: false, error: 'requiresApproval must be a boolean.' };
  }
  return {
    ok: true,
    grant: { personaId: record.personaId, scopes: normalizeScopes(raw), requiresApproval: record.requiresApproval },
  };
}

export function parsePersonaGrants(value: unknown): GrantParse {
  if (!Array.isArray(value)) return { ok: false, error: 'personas must be an array of persona grants.' };
  const grants: PersonaGrant[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const parsed = parsePersonaGrant(item);
    if (!parsed.ok) return parsed;
    if (seen.has(parsed.grant.personaId)) return { ok: false, error: 'personaId is repeated.' };
    seen.add(parsed.grant.personaId);
    grants.push(parsed.grant);
  }
  return { ok: true, grants };
}

export function grantsFromRows(rows: readonly PermissionRow[]): Map<string, PersonaGrant[]> {
  const byKey = new Map<string, PersonaGrant[]>();
  for (const row of rows) {
    const scopes = Array.isArray(row.scopes) ? normalizeScopes(row.scopes.filter((scope): scope is string => typeof scope === 'string')) : [];
    const list = byKey.get(row.api_key_id) ?? [];
    list.push({ personaId: row.persona_id, scopes, requiresApproval: row.requires_approval !== false });
    byKey.set(row.api_key_id, list);
  }
  return byKey;
}

export function grantRequiresApproval(grants: readonly PersonaGrant[] | 'all', personaId: string): boolean {
  return grants !== 'all' && grants.some((item) => item.personaId === personaId && item.requiresApproval);
}

export function missingScope(grants: readonly PersonaGrant[] | null, personaId: string, scope: PipelineScope): boolean {
  if (grants === null) return true;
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
    .select('api_key_id, persona_id, scopes, requires_approval')
    .eq('api_key_id', keyId);
  if (error) return { grants: null, error };
  const rows = (data ?? []) as PermissionRow[];
  if (rows.length === 0) return { grants: [], error: null };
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
      requires_approval: grant.requiresApproval,
    })),
  );
  if (inserted.error) logger.error('[api-key-permissions] insert failed', inserted.error);
  return inserted.error;
}
