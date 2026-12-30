import { describe, it, expect } from 'vitest';
import {
  boundProvidersOf,
  composerMediaKindForSlot,
  personaCoverageGaps,
  postCoverageGaps,
} from '../coverage-warning';
import { emptyPersonaDefaultAccounts } from '../persona-publishing-accounts';

function boundWith(providers: string[]) {
  const accounts = emptyPersonaDefaultAccounts();
  for (const provider of providers) {
    (accounts as Record<string, string[]>)[provider] = [`${provider}-1`];
  }
  return accounts;
}

describe('composerMediaKindForSlot', () => {
  it('maps slot media to composer media kinds', () => {
    expect(composerMediaKindForSlot(null)).toBeNull();
    expect(composerMediaKindForSlot(undefined)).toBeNull();
    expect(composerMediaKindForSlot({ kind: 'upload', url: 'https://x/v.mp4', contentType: 'video/mp4' })).toBe('video');
    expect(composerMediaKindForSlot({ kind: 'upload', url: 'https://x/i.png', contentType: 'image/png' })).toBe('image');
    expect(composerMediaKindForSlot({ kind: 'image', url: 'https://x/i.png', contentType: 'image/png' })).toBe('image');
    expect(composerMediaKindForSlot({ kind: 'text', url: null, contentType: null })).toBe('text');
  });
});

describe('boundProvidersOf', () => {
  it('lists only providers with at least one bound account, in registry order', () => {
    expect(boundProvidersOf(boundWith(['tumblr', 'youtube', 'blogger']))).toEqual([
      'youtube',
      'tumblr',
      'blogger',
    ]);
    expect(boundProvidersOf(emptyPersonaDefaultAccounts())).toEqual([]);
  });
});

describe('postCoverageGaps', () => {
  it('flags a bound compatible network that is not part of the post', () => {
    const gaps = postCoverageGaps({
      boundProviders: boundProvidersOf(boundWith(['youtube', 'bluesky', 'tumblr'])),
      postProviders: ['youtube'],
      mediaKind: 'video',
      pinterestHasBoard: false,
    });
    expect(gaps).toEqual([
      { provider: 'bluesky', reason: null },
      { provider: 'tumblr', reason: null },
    ]);
  });

  it('returns no gaps when the post covers every bound compatible network', () => {
    const gaps = postCoverageGaps({
      boundProviders: boundProvidersOf(boundWith(['youtube', 'bluesky'])),
      postProviders: ['youtube', 'bluesky'],
      mediaKind: 'video',
      pinterestHasBoard: false,
    });
    expect(gaps).toEqual([]);
  });

  it('ignores bound networks that are incompatible with the media kind', () => {
    const gaps = postCoverageGaps({
      boundProviders: boundProvidersOf(boundWith(['youtube', 'blogger', 'ghost'])),
      postProviders: ['youtube'],
      mediaKind: 'video',
      pinterestHasBoard: false,
    });
    expect(gaps).toEqual([]);
  });

  it('keeps text-only networks for a text post', () => {
    const gaps = postCoverageGaps({
      boundProviders: boundProvidersOf(boundWith(['youtube', 'blogger'])),
      postProviders: [],
      mediaKind: 'text',
      pinterestHasBoard: false,
    });
    expect(gaps).toEqual([{ provider: 'blogger', reason: null }]);
  });

  it('shows the no-board reason for Pinterest when an account has no default board', () => {
    const gaps = postCoverageGaps({
      boundProviders: boundProvidersOf(boundWith(['youtube', 'pinterest'])),
      postProviders: ['youtube'],
      mediaKind: 'video',
      pinterestHasBoard: false,
    });
    expect(gaps).toEqual([{ provider: 'pinterest', reason: 'no-board' }]);
  });

  it('shows no reason for Pinterest when its accounts have a default board', () => {
    const gaps = postCoverageGaps({
      boundProviders: boundProvidersOf(boundWith(['pinterest'])),
      postProviders: [],
      mediaKind: 'image',
      pinterestHasBoard: true,
    });
    expect(gaps).toEqual([{ provider: 'pinterest', reason: null }]);
  });
});

describe('personaCoverageGaps', () => {
  it('flags bound networks with no posts in the window', () => {
    const gaps = personaCoverageGaps({
      boundProviders: boundProvidersOf(boundWith(['youtube', 'blogger', 'tumblr'])),
      recentProviders: ['youtube'],
      pinterestHasBoard: true,
    });
    expect(gaps).toEqual([
      { provider: 'tumblr', reason: null },
      { provider: 'blogger', reason: null },
    ]);
  });

  it('returns no gaps when every bound network posted recently', () => {
    const gaps = personaCoverageGaps({
      boundProviders: boundProvidersOf(boundWith(['youtube', 'blogger'])),
      recentProviders: ['blogger', 'youtube'],
      pinterestHasBoard: false,
    });
    expect(gaps).toEqual([]);
  });

  it('shows the no-board reason for an idle Pinterest with no board anywhere', () => {
    const gaps = personaCoverageGaps({
      boundProviders: boundProvidersOf(boundWith(['pinterest'])),
      recentProviders: [],
      pinterestHasBoard: false,
    });
    expect(gaps).toEqual([{ provider: 'pinterest', reason: 'no-board' }]);
  });
});
