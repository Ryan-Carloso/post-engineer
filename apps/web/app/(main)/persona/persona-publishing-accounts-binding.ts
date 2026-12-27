import { logger } from '@/lib/logger';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/providers/registry';
import { PROVIDER_LABELS } from '@/lib/account-options';
import { emptyPersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';

export type PublishingProvider = SocialProvider;
export type PublishingBinding = Record<PublishingProvider, string[]>;

export const PROVIDERS: readonly { provider: PublishingProvider; label: string }[] = SOCIAL_PROVIDERS.map((provider) => ({
  provider,
  label: PROVIDER_LABELS[provider],
}));

const EMPTY_BINDING: PublishingBinding = emptyPersonaDefaultAccounts();

interface BindingResponse {
  success: boolean;
  defaults?: unknown;
  error?: string;
}

function normalizeBinding(raw: unknown): PublishingBinding {
  const out: PublishingBinding = { ...EMPTY_BINDING };
  if (raw !== null && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    for (const { provider } of PROVIDERS) {
      const value = record[provider];
      if (Array.isArray(value)) {
        out[provider] = value.filter((id): id is string => typeof id === 'string');
      }
    }
  }
  return out;
}

function describeFailure(fallback: string, body: BindingResponse | null): string {
  return body !== null && typeof body.error === 'string' && body.error !== '' ? body.error : fallback;
}

export const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function fetchBinding(personaId: string, loadError: string): Promise<PublishingBinding> {
  if (!UUID_SHAPE.test(personaId)) {
    logger.warn('[persona-publishing-accounts] non-uuid personaId; skipping binding fetch', {
      persona_id: personaId,
    });
    return emptyPersonaDefaultAccounts();
  }
  const res = await fetch(`/api/persona/publishing-accounts?personaId=${encodeURIComponent(personaId)}`);
  if (!res.ok) notifyIfSessionExpired(res);
  let body: BindingResponse | null;
  try {
    body = (await res.json()) as BindingResponse;
  } catch {
    body = null;
  }
  if (!res.ok || body === null || body.success !== true) throw new Error(describeFailure(loadError, body));
  return normalizeBinding(body.defaults);
}

export function connectedIdsByProvider(
  ids: Partial<Record<PublishingProvider, string[] | undefined>>,
): Partial<Record<PublishingProvider, string[]>> {
  const connected: Partial<Record<PublishingProvider, string[]>> = {};
  for (const provider of SOCIAL_PROVIDERS) {
    const providerIds = ids[provider];
    if (providerIds !== undefined) connected[provider] = providerIds;
  }
  return connected;
}

export async function savePublishingAccounts(
  personaId: string,
  accounts: PublishingBinding,
  saveError: string,
): Promise<void> {
  const res = await fetch(`/api/persona/publishing-accounts?personaId=${encodeURIComponent(personaId)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ accounts }),
  });
  if (!res.ok) notifyIfSessionExpired(res);
  let body: BindingResponse;
  try {
    body = (await res.json()) as BindingResponse;
  } catch {
    throw new Error(saveError);
  }
  if (!res.ok || body.success !== true) {
    throw new Error(typeof body.error === 'string' && body.error !== '' ? body.error : saveError);
  }
}
