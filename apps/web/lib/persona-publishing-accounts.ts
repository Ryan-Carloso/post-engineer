import type { SupabaseClient } from '@supabase/supabase-js';
import { SOCIAL_PROVIDERS, type SocialProvider } from './providers/registry';

export type PersonaDefaultAccounts = Record<SocialProvider, string[]>;

export function emptyPersonaDefaultAccounts(): PersonaDefaultAccounts {
  return { youtube: [], instagram: [], bluesky: [], linkedin: [], threads: [], facebook: [], pinterest: [], '3speak': [], rumble: [], fanvue: [], telegram: [], tumblr: [], ghost: [], wordpress: [], blogger: [], mastodon: [], devto: [], hashnode: [] };
}

export function totalBoundAccounts(accounts: PersonaDefaultAccounts): number {
  let total = 0;
  for (const ids of Object.values(accounts)) total += ids.length;
  return total;
}

export function samePublishingAccounts(a: PersonaDefaultAccounts, b: PersonaDefaultAccounts): boolean {
  for (const provider of SOCIAL_PROVIDERS) {
    const left = a[provider];
    const right = b[provider];
    if (left.length !== right.length) return false;
    const rightSet = new Set(right);
    if (left.some((id) => !rightSet.has(id))) return false;
  }
  return true;
}

export function prunePublishingAccounts(
  accounts: PersonaDefaultAccounts,
  connected: Partial<Record<SocialProvider, string[]>>,
): PersonaDefaultAccounts {
  const pruned = emptyPersonaDefaultAccounts();
  for (const provider of SOCIAL_PROVIDERS) {
    const allowed = connected[provider];
    pruned[provider] =
      allowed === undefined ? [...accounts[provider]] : accounts[provider].filter((id) => allowed.includes(id));
  }
  return pruned;
}

const AT_LEAST_ONE_BOUND_ACCOUNT_ERROR =
  'A persona must have at least one bound account.';

function isSocialProvider(value: unknown): value is SocialProvider {
  return (
    typeof value === 'string' &&
    (SOCIAL_PROVIDERS as readonly string[]).includes(value)
  );
}

function normalizePublishingAccountsInput(
  accounts: unknown,
): PersonaDefaultAccounts {
  if (typeof accounts !== 'object' || accounts === null || Array.isArray(accounts)) {
    const invalid = new Error('accounts must be an object mapping providers to account id arrays.');
    (invalid as { code?: string }).code = 'VALIDATION_FAILED';
    throw invalid;
  }
  const wanted = emptyPersonaDefaultAccounts();
  for (const [rawProvider, rawIds] of Object.entries(accounts as Record<string, unknown>)) {
    if (!isSocialProvider(rawProvider)) {
      const invalid = new Error(`Unknown provider: ${rawProvider}.`);
      (invalid as { code?: string }).code = 'VALIDATION_FAILED';
      throw invalid;
    }
    if (!Array.isArray(rawIds)) {
      const invalid = new Error(`Accounts for ${rawProvider} must be an array of account ids.`);
      (invalid as { code?: string }).code = 'INVALID_PARAMS';
      throw invalid;
    }
    wanted[rawProvider] = [...new Set(rawIds.map((id) => String(id).trim()).filter((id) => id !== ''))];
  }
  return wanted;
}

export function parsePublishingAccountsField(
  raw: unknown,
): { ok: true; accounts: PersonaDefaultAccounts } | { ok: false; error: string } {
  if (raw === null || raw === undefined || typeof raw !== 'string') {
    return { ok: false, error: 'Select at least one publishing account for this persona.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'publishingAccounts must be valid JSON.' };
  }
  let accounts: PersonaDefaultAccounts;
  try {
    accounts = normalizePublishingAccountsInput(parsed);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Invalid publishingAccounts.' };
  }
  if (totalBoundAccounts(accounts) === 0) {
    return { ok: false, error: 'Select at least one publishing account for this persona.' };
  }
  return { ok: true, accounts };
}

async function validateOwnedAccounts(
  supabase: SupabaseClient,
  userId: string,
  wanted: PersonaDefaultAccounts,
): Promise<void> {
  const needed = new Set<string>();
  for (const ids of Object.values(wanted)) for (const id of ids) needed.add(id);
  if (needed.size === 0) return;
  const { data: rows, error: accountsError } = await supabase
    .from('social_accounts')
    .select('provider, provider_account_id')
    .eq('user_id', userId);
  if (accountsError) {
    throw new Error(`Failed to list social accounts: ${accountsError.message}`);
  }
  const owned = new Set<string>();
  for (const row of rows ?? []) {
    const provider = (row as { provider: unknown }).provider;
    const accountId = (row as { provider_account_id: unknown }).provider_account_id;
    if (typeof provider === 'string' && typeof accountId === 'string') {
      owned.add(`${provider}:${accountId}`);
    }
  }
  for (const provider of SOCIAL_PROVIDERS) {
    for (const id of wanted[provider]) {
      if (!owned.has(`${provider}:${id}`)) {
        const invalid = new Error(
          `Account ${id} is not a connected ${provider} account of this user.`,
        );
        (invalid as { code?: string }).code = 'INVALID_PROVIDER_ACCOUNT';
        throw invalid;
      }
    }
  }
}

async function assertOwnedPersona(supabase: SupabaseClient, personaId: string, userId: string): Promise<void> {
  const { data: persona, error: personaError } = await supabase
    .from('personas')
    .select('id')
    .eq('id', personaId)
    .eq('user_id', userId)
    .maybeSingle();
  if (personaError) {
    throw new Error(`Failed to load persona: ${personaError.message}`);
  }
  if (!persona) {
    const notFound = new Error('Persona not found.');
    (notFound as { code?: string }).code = 'PERSONA_NOT_FOUND';
    throw notFound;
  }
}

export async function getPersonaDefaultAccounts(
  supabase: SupabaseClient,
  personaId: string,
  userId: string,
): Promise<PersonaDefaultAccounts> {
  await assertOwnedPersona(supabase, personaId, userId);

  const defaults = emptyPersonaDefaultAccounts();
  const { data, error } = await supabase
    .from('persona_default_accounts')
    .select('provider, provider_account_id')
    .eq('persona_id', personaId);
  if (error) {
    throw new Error(`Failed to list persona default accounts: ${error.message}`);
  }
  for (const row of data ?? []) {
    const provider = (row as { provider: unknown }).provider;
    const accountId = (row as { provider_account_id: unknown }).provider_account_id;
    if (!isSocialProvider(provider) || typeof accountId !== 'string' || accountId === '') continue;
    defaults[provider].push(accountId);
  }
  return defaults;
}

export async function getPersonaDefaultAccountsForPersonas(
  supabase: SupabaseClient,
  personaIds: string[],
): Promise<Map<string, PersonaDefaultAccounts>> {
  const byPersona = new Map<string, PersonaDefaultAccounts>();
  for (const id of personaIds) byPersona.set(id, emptyPersonaDefaultAccounts());
  if (personaIds.length === 0) return byPersona;
  const { data, error } = await supabase
    .from('persona_default_accounts')
    .select('persona_id, provider, provider_account_id')
    .in('persona_id', personaIds);
  if (error) {
    throw new Error(`Failed to list persona default accounts: ${error.message}`);
  }
  for (const row of data ?? []) {
    const personaId = (row as { persona_id: unknown }).persona_id;
    const provider = (row as { provider: unknown }).provider;
    const accountId = (row as { provider_account_id: unknown }).provider_account_id;
    if (typeof personaId !== 'string') continue;
    const defaults = byPersona.get(personaId);
    if (!defaults) continue;
    if (!isSocialProvider(provider) || typeof accountId !== 'string' || accountId === '') continue;
    defaults[provider].push(accountId);
  }
  return byPersona;
}

function stringFieldValues(rows: { [field: string]: unknown }[] | null, field: string): string[] {
  const values: string[] = [];
  if (rows !== null) {
    for (const row of rows) {
      const value = row[field];
      if (typeof value === 'string' && value !== '') values.push(value);
    }
  }
  return values;
}

export async function listAccountBoundPersonaIds(
  supabase: SupabaseClient,
  userId: string,
  provider: SocialProvider,
  providerAccountId: string,
): Promise<string[]> {
  const { data, error } = await supabase
    .from('persona_default_accounts')
    .select('persona_id')
    .eq('provider', provider)
    .eq('provider_account_id', providerAccountId);
  if (error) {
    throw new Error(`Failed to list account persona bindings: ${error.message}`);
  }
  const boundIds = [...new Set(stringFieldValues(data, 'persona_id'))];
  if (boundIds.length === 0) return [];
  const { data: owned, error: ownedError } = await supabase
    .from('personas')
    .select('id')
    .eq('user_id', userId)
    .in('id', boundIds);
  if (ownedError) {
    throw new Error(`Failed to list account persona bindings: ${ownedError.message}`);
  }
  return stringFieldValues(owned, 'id');
}

interface PersonaBindingRow {
  persona_id: string;
  provider: string;
  provider_account_id: string;
}

function bindingRowKey(row: PersonaBindingRow): string {
  return `${row.provider}\u0000${row.provider_account_id}`;
}

async function listPersonaBindingRows(
  supabase: SupabaseClient,
  personaId: string,
): Promise<PersonaBindingRow[]> {
  const { data: currentRows, error: listError } = await supabase
    .from('persona_default_accounts')
    .select('provider, provider_account_id')
    .eq('persona_id', personaId);
  if (listError) {
    throw new Error(`Failed to list persona default accounts: ${listError.message}`);
  }
  const existing: PersonaBindingRow[] = [];
  const rows: unknown[] = Array.isArray(currentRows) ? currentRows : [];
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue;
    const provider = (row as { provider: unknown }).provider;
    const accountId = (row as { provider_account_id: unknown }).provider_account_id;
    if (typeof provider !== 'string' || typeof accountId !== 'string') continue;
    existing.push({ persona_id: personaId, provider, provider_account_id: accountId });
  }
  return existing;
}

async function deleteBindingRow(supabase: SupabaseClient, row: PersonaBindingRow): Promise<string | null> {
  const { error } = await supabase
    .from('persona_default_accounts')
    .delete()
    .eq('persona_id', row.persona_id)
    .eq('provider', row.provider)
    .eq('provider_account_id', row.provider_account_id);
  return error ? error.message : null;
}

async function replacePersonaBindingRows(
  supabase: SupabaseClient,
  personaId: string,
  wanted: PersonaDefaultAccounts,
): Promise<void> {
  const existing = await listPersonaBindingRows(supabase, personaId);
  const wantedRows: PersonaBindingRow[] = [];
  for (const provider of SOCIAL_PROVIDERS) {
    for (const id of wanted[provider]) {
      wantedRows.push({ persona_id: personaId, provider, provider_account_id: id });
    }
  }
  const existingKeys = new Set(existing.map(bindingRowKey));
  const wantedKeys = new Set(wantedRows.map(bindingRowKey));
  const additions = wantedRows.filter((row) => !existingKeys.has(bindingRowKey(row)));
  const removals = existing.filter((row) => !wantedKeys.has(bindingRowKey(row)));

  if (additions.length > 0) {
    const { error: insertError } = await supabase.from('persona_default_accounts').insert(additions);
    if (insertError) {
      throw new Error(`Failed to save persona default accounts: ${insertError.message}`);
    }
  }
  for (const row of removals) {
    const deleteError = await deleteBindingRow(supabase, row);
    if (deleteError !== null) {
      for (const added of additions) {
        await deleteBindingRow(supabase, added);
      }
      throw new Error(`Failed to replace persona default accounts: ${deleteError}`);
    }
  }
}

export interface SetPersonaDefaultAccountsParams {
  supabase: SupabaseClient;
  userId: string;
  personaId: string;
  accounts: Partial<Record<string, string[]>>;
}

export async function setPersonaDefaultAccounts({
  supabase,
  userId,
  personaId,
  accounts,
}: SetPersonaDefaultAccountsParams): Promise<PersonaDefaultAccounts> {
  await assertOwnedPersona(supabase, personaId, userId);

  const wanted = normalizePublishingAccountsInput(accounts);
  if (totalBoundAccounts(wanted) === 0) {
    const invalid = new Error(AT_LEAST_ONE_BOUND_ACCOUNT_ERROR);
    (invalid as { code?: string }).code = 'VALIDATION_FAILED';
    throw invalid;
  }

  await validateOwnedAccounts(supabase, userId, wanted);

  await replacePersonaBindingRows(supabase, personaId, wanted);
  return wanted;
}
