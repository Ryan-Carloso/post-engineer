import { providersForMedia, type ComposerMediaKind } from './post-composer/compose';
import { SOCIAL_PROVIDERS, type SocialProvider } from './providers/registry';
import type { PersonaDefaultAccounts } from './persona-publishing-accounts';

export type CoverageGapReason = 'no-board';

export interface CoverageGap {
  provider: SocialProvider;
  reason: CoverageGapReason | null;
}

export function boundProvidersOf(accounts: PersonaDefaultAccounts): SocialProvider[] {
  return SOCIAL_PROVIDERS.filter((provider) => (accounts[provider]?.length ?? 0) > 0);
}

function gapReason(
  provider: SocialProvider,
  pinterestBoardMissing: boolean,
): CoverageGapReason | null {
  return provider === 'pinterest' && pinterestBoardMissing ? 'no-board' : null;
}

export function postCoverageGaps(input: {
  boundProviders: readonly SocialProvider[];
  postProviders: readonly string[];
  mediaKind: ComposerMediaKind;
  pinterestBoardId: string | null;
}): CoverageGap[] {
  const compatible = new Set<string>(providersForMedia(input.mediaKind));
  const posted = new Set(input.postProviders);
  const boardMissing = input.pinterestBoardId === null || input.pinterestBoardId.trim() === '';
  return input.boundProviders
    .filter((provider) => compatible.has(provider) && !posted.has(provider))
    .map((provider) => ({ provider, reason: gapReason(provider, boardMissing) }));
}

export function personaCoverageGaps(input: {
  boundProviders: readonly SocialProvider[];
  recentProviders: readonly string[];
  pinterestHasBoard: boolean;
}): CoverageGap[] {
  const recent = new Set(input.recentProviders);
  return input.boundProviders
    .filter((provider) => !recent.has(provider))
    .map((provider) => ({ provider, reason: gapReason(provider, !input.pinterestHasBoard) }));
}
