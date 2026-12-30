import { describe, expect, it } from 'vitest';
import type { LivePost } from '../live-counts';
import { networkSiteUrls } from '../network-site-url';

function post(id: string, outcomes: unknown[]): LivePost {
  return { id, personaId: 'p', publishedAt: '2026-12-29T10:00:00.000Z', outcomes };
}

describe('networkSiteUrls', () => {
  it('links each network to its newest published post and skips failed or unsafe links', () => {
    const urls = networkSiteUrls([
      post('new', [
        { provider: 'mastodon', status: 'published', permalink: 'https://mastodon.social/@a/2' },
        { provider: 'tumblr', status: 'failed', permalink: 'https://a.tumblr.com/post/2' },
      ]),
      post('old', [
        { provider: 'mastodon', status: 'published', permalink: 'https://mastodon.social/@a/1' },
        { provider: 'tumblr', status: 'published', permalink: 'http://a.tumblr.com/post/1' },
      ]),
    ]);
    expect(urls.get('mastodon')).toBe('https://mastodon.social/@a/2');
    expect(urls.has('tumblr')).toBe(false);
  });

  it('sends Blogger to its dashboard, where the owner sees the views', () => {
    const urls = networkSiteUrls([post('new', [{ provider: 'blogger', status: 'published', permalink: 'https://a.blogspot.com/x' }])]);
    expect(urls.get('blogger')).toBe('https://www.blogger.com/');
  });
});
