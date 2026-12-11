import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { AccountNeedsReconnectWarning } from '@/lib/account-needs-reconnect';
import { getPersonaDefaultAccounts, type PersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import type { Provider } from './providers-validation';
import { validateAccounts } from './validate-accounts';
import { loadPublishBinding } from './bound-accounts';

async function resolvePublishingAccounts(
  supabase: SupabaseClient,
  personaId: string,
  explicitAccounts: Record<string, string[] | undefined> | undefined,
  bound: PersonaDefaultAccounts | undefined,
  userId: string,
): Promise<Record<string, string[] | undefined>> {
  const accounts = explicitAccounts ?? {};
  if (Object.keys(accounts).length === 0) {
    if (bound !== undefined) return bound;
    return getPersonaDefaultAccounts(supabase, personaId, userId);
  }
  return accounts;
}

export async function resolvePublishAccounts(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  providers: Provider[],
  accounts: Record<string, string[] | undefined> | undefined,
  route: string,
): Promise<
  | { accountIds: Record<Provider, string[]>; reconnectWarning: AccountNeedsReconnectWarning | null }
  | NextResponse
> {
  const bound = await loadPublishBinding(supabase, personaId, userId, route);
  if (bound instanceof NextResponse) return bound;
  const resolved = await resolvePublishingAccounts(supabase, personaId, accounts, bound, userId);
  return validateAccounts(supabase, userId, providers, resolved, bound);
}
