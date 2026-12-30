import { SOCIAL_PROVIDERS, type SocialProvider } from '@/lib/contracts/providers';
import { providersForMedia, type ComposerDraft, type ComposerMediaKind } from '@/lib/post-composer/compose';
import { emptyPersonaDefaultAccounts, totalBoundAccounts, type PersonaDefaultAccounts } from '@/lib/persona-publishing-accounts';
import type { PersonaRecord } from '@/lib/persona-record';
import type { PublicAccountItem } from '@/lib/providers/registry';

export function pruneAccounts(
  accounts: Partial<Record<SocialProvider, string[]>>,
  kind: ComposerMediaKind | null,
): Partial<Record<SocialProvider, string[]>> {
  const allowed = new Set<SocialProvider>(providersForMedia(kind));
  const kept: Partial<Record<SocialProvider, string[]>> = {};
  for (const provider of SOCIAL_PROVIDERS) {
    const ids = accounts[provider];
    if (ids !== undefined && ids.length > 0 && allowed.has(provider)) kept[provider] = ids;
  }
  return kept;
}

export function pruneDisconnectedAccounts(
  accounts: Partial<Record<SocialProvider, string[]>>,
  connected: ReadonlySet<string>,
): Partial<Record<SocialProvider, string[]>> {
  const kept: Partial<Record<SocialProvider, string[]>> = {};
  for (const provider of SOCIAL_PROVIDERS) {
    const ids = accounts[provider];
    if (ids === undefined) continue;
    const visible = ids.filter((id) => connected.has(`${provider}\0${id}`));
    if (visible.length > 0) kept[provider] = visible;
  }
  return kept;
}

export function preselectedAccounts(
  bound: PersonaDefaultAccounts,
  kind: ComposerMediaKind | null,
): Partial<Record<SocialProvider, string[]>> {
  const allowed = new Set<SocialProvider>(providersForMedia(kind));
  const selected: Partial<Record<SocialProvider, string[]>> = {};
  for (const provider of SOCIAL_PROVIDERS) {
    if (allowed.has(provider) && bound[provider].length > 0) {
      selected[provider] = [...bound[provider]];
    }
  }
  return selected;
}

export function personaDraftPatch(
  persona: PersonaRecord | undefined,
  mediaKind: ComposerDraft['mediaKind'],
  connectedAccountIds: ReadonlySet<string>,
): Pick<ComposerDraft, 'personaId' | 'pinterestBoardId' | 'accounts'> {
  if (persona === undefined) return { personaId: null, pinterestBoardId: '', accounts: {} };
  return {
    personaId: persona.id,
    pinterestBoardId: '',
    accounts: pruneDisconnectedAccounts(
      preselectedAccounts(persona.boundAccounts ?? emptyPersonaDefaultAccounts(), mediaKind),
      connectedAccountIds,
    ),
  };
}

export function suggestPersona(
  draft: ComposerDraft,
  persona: PersonaRecord,
  connectedAccountIds: ReadonlySet<string>,
): ComposerDraft {
  if (draft.personaId !== null) return draft;
  return { ...draft, ...personaDraftPatch(persona, draft.mediaKind, connectedAccountIds) };
}

export function onlyPublishablePersona(personas: readonly PersonaRecord[]): PersonaRecord | null {
  const [persona, ...others] = personas;
  if (persona === undefined || others.length > 0 || persona.boundAccounts === undefined) return null;
  return totalBoundAccounts(persona.boundAccounts) > 0 ? persona : null;
}

export function defaultBoardOf(accounts: readonly PublicAccountItem[] | undefined, accountId: string | null): string | null {
  if (accounts === undefined || accountId === null) return null;
  for (const account of accounts) {
    if (account.provider === 'pinterest' && account.providerAccountId === accountId) return account.defaultBoard?.id ?? null;
  }
  return null;
}
