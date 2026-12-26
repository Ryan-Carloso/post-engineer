import type { SupabaseClient } from '@supabase/supabase-js';
import { ERROR_CODES, formatErrorMessage } from '@/lib/error-codes';
import { getPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import type { SocialProvider } from '@/lib/providers/registry';

export type PublishGate =
  | { ok: true }
  | { ok: false; failure: { status: 400 | 403 | 404 | 500; error: string; code?: string; personaId?: string; field?: string } };

export interface PublishCallerAuth {
  userId: string;
  isApiKey?: boolean;
  keyId?: string;
}

export function resolvePublishGate(auth: PublishCallerAuth): PublishGate {
  if (auth.isApiKey === true && typeof auth.keyId !== 'string') {
    return { ok: false, failure: { status: 403, error: 'API key is required.' } };
  }
  return { ok: true };
}

export function gateFailureExtra(
  failure: Extract<PublishGate, { ok: false }>['failure'],
): { code?: string; personaId?: string } {
  const extra: { code?: string; personaId?: string } = {};
  if (failure.code !== undefined) extra.code = failure.code;
  if (failure.personaId !== undefined) extra.personaId = failure.personaId;
  return extra;
}

export async function validateDirectPersonaBinding(
  supabase: SupabaseClient,
  userId: string,
  personaId: string,
  provider: SocialProvider,
  accountIds: readonly string[],
): Promise<Extract<PublishGate, { ok: false }> | null> {
  let bound;
  try {
    bound = await getPersonaDefaultAccounts(supabase, personaId, userId);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === ERROR_CODES.PERSONA_NOT_FOUND) {
      return {
        ok: false,
        failure: {
          status: 404,
          error: formatErrorMessage(ERROR_CODES.PERSONA_NOT_FOUND),
          code: ERROR_CODES.PERSONA_NOT_FOUND,
          field: 'personaId',
        },
      };
    }
    return { ok: false, failure: { status: 500, error: formatErrorMessage(ERROR_CODES.INTERNAL_ERROR), code: ERROR_CODES.INTERNAL_ERROR } };
  }
  if (accountIds.length === 0 || accountIds.some((accountId) => !bound[provider].includes(accountId))) {
    return {
      ok: false,
      failure: {
        status: 400,
        error: formatErrorMessage(ERROR_CODES.ACCOUNT_NOT_BOUND_TO_PERSONA, { provider }),
        code: ERROR_CODES.ACCOUNT_NOT_BOUND_TO_PERSONA,
        field: 'personaId',
      },
    };
  }
  return null;
}
