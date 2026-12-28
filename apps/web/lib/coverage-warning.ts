import { providersForMedia, type ComposerMediaKind } from './post-composer/compose';
import { SOCIAL_PROVIDERS, type SocialProvider } from './providers/registry';
import type { PersonaDefaultAccounts } from './persona-publishing-accounts';
import { displayMediaKind, type SlotMedia } from './slot-detail';

export interface CoverageGap {
  provider: SocialProvider;
  reason: 'no-board' | null;
}

export function composerMediaKindForSlot(media: SlotMedia | null | undefined): ComposerMediaKind | null {
  if (media === null || typeof media !== 'object') return null;
  const display = displayMediaKind(media.kind, media.contentType);
  if (display === 'image') return 'image';
  if (display === 'text') return 'text';
  if (display === 'upload') return 'video';
  return null;
}

export function boundProvidersOf(accounts: PersonaDefaultAccounts): SocialProvider[] {
  return SOCIAL_PROVIDERS.filter((provider) => (accounts[provider]?.length ?? 0) > 0);
}

function gapReason(
  provider: SocialProvider,
  pinterestBoardMissing: boolean,
): 'no-board' | null {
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
