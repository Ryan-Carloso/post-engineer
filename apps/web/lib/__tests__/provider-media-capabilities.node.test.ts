import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findRepoRoot } from '@/test/repo-root';

const shared = await import(
  pathToFileURL(join(findRepoRoot(import.meta.url), 'shared/contracts/providers.ts')).href,
) as typeof import('@/lib/contracts/providers');

describe('provider media capabilities', () => {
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
    expect(shared.providerSupportsMediaKind('mastodon', 'image')).toBe(true);
    expect(shared.providerSupportsMediaKind('mastodon', 'video')).toBe(true);
    expect(shared.providerSupportsMediaKind('youtube', 'image')).toBe(false);
    expect(shared.providerSupportsMediaKind('youtube', 'video')).toBe(true);
    expect(shared.providerSupportsMediaKind('3speak', 'image')).toBe(false);
    expect(shared.providerSupportsMediaKind('not-a-provider', 'image')).toBe(false);
    expect(shared.providerSupportsMediaKind('', 'video')).toBe(false);
  });

  it('maps the Mastodon publish account field and schedule column', () => {
    expect(shared.PUBLISH_ACCOUNT_FIELDS.mastodon).toBe('mastodonAccountIds');
    expect(shared.SCHEDULE_ACCOUNT_COLUMNS.mastodon).toBe('mastodon_account_ids');
  });
});
