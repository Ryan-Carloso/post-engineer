import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';
import {
  mediaKindForContentType,
  isMediaKind,
  providerSupportsMedia,
} from '../../../../shared/contracts/providers';

const shared = await import(
  pathToFileURL(join(findRepoRoot(import.meta.url), 'shared/contracts/providers.ts')).href,
) as typeof import('@/lib/contracts/providers');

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

  it('treats Mastodon as a web-only connect provider and a valid image provider', () => {
    expect(shared.WEB_ONLY_CONNECT_PROVIDERS).toEqual(['mastodon']);
    expect(shared.isWebOnlyConnectProvider('mastodon')).toBe(true);
    expect(shared.isWebOnlyConnectProvider('youtube')).toBe(false);
    expect(shared.isWebOnlyConnectProvider(null)).toBe(false);
    expect(shared.OAUTH_CONNECT_PROVIDERS).not.toContain('mastodon');
    expect(shared.IMAGE_PROVIDERS).toContain('mastodon');
    expect(shared.isImageProvider('mastodon')).toBe(true);
    expect(shared.isImageProvider('youtube')).toBe(false);
  });

  it('reports Mastodon media capabilities and rejects unsupported kinds', () => {
    expect(shared.providerSupportsMedia('mastodon', 'image')).toBe(true);
    expect(shared.providerSupportsMedia('mastodon', 'video')).toBe(true);
    expect(shared.providerSupportsMedia('youtube', 'image')).toBe(false);
    expect(shared.providerSupportsMedia('youtube', 'video')).toBe(true);
    expect(shared.providerSupportsMedia('3speak', 'image')).toBe(false);
  });

  it('maps the Mastodon publish account field and schedule column', () => {
    expect(shared.PUBLISH_ACCOUNT_FIELDS.mastodon).toBe('mastodonAccountIds');
    expect(shared.SCHEDULE_ACCOUNT_COLUMNS.mastodon).toBe('mastodon_account_ids');
  });
});
