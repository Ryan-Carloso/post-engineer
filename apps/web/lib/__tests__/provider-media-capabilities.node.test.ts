import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

import { findRepoRoot } from '@/test/repo-root';

type Providers = typeof import('@/lib/contracts/providers');
const { mediaKindForContentType, isMediaKind, providerSupportsMedia } =
  (await import(pathToFileURL(join(findRepoRoot(import.meta.url), 'shared/contracts/providers.ts')).href)) as unknown as Providers;

describe('provider media capabilities', () => {
  it('recognizes media kinds', () => {
    expect(isMediaKind('image')).toBe(true);
    expect(isMediaKind('video')).toBe(true);
    expect(isMediaKind('audio')).toBe(false);
    expect(isMediaKind(null)).toBe(false);
  });

  it('derives the media kind from the content type', () => {
    expect(mediaKindForContentType('image/jpeg')).toBe('image');
    expect(mediaKindForContentType('video/mp4')).toBe('video');
    expect(mediaKindForContentType('application/pdf')).toBeNull();
  });

  it('rejects media kinds a provider does not support', () => {
    expect(providerSupportsMedia('youtube', 'image')).toBe(false);
    expect(providerSupportsMedia('youtube', 'video')).toBe(true);
  });

  it('requires the content type to match the declared media kind', () => {
    expect(providerSupportsMedia('wordpress', 'image', 'image/png')).toBe(true);
    expect(providerSupportsMedia('wordpress', 'image', 'video/mp4')).toBe(false);
    expect(providerSupportsMedia('wordpress', 'video', 'video/mp4')).toBe(true);
    expect(providerSupportsMedia('wordpress', 'video', 'image/png')).toBe(false);
    expect(providerSupportsMedia('wordpress', 'image', null)).toBe(true);
    expect(providerSupportsMedia('wordpress', 'image', '')).toBe(true);
  });
});
