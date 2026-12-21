import { describe, it, expect } from 'vitest';
import { resolvePublishLinks } from '../publish-links';

describe('resolvePublishLinks', () => {
  it('uses the YouTube videoUrl as-is', () => {
    expect(
      resolvePublishLinks([
        { provider: 'youtube', videoUrl: 'https://www.youtube.com/watch?v=abc123' },
      ]),
    ).toEqual([
      { provider: 'youtube', url: 'https://www.youtube.com/watch?v=abc123' },
    ]);
  });

  it('keeps the account id so the detail page can put the link on its account row', () => {
    expect(
      resolvePublishLinks([
        { provider: 'youtube', accountId: 'ch1', videoUrl: 'https://www.youtube.com/watch?v=abc123' },
        { provider: 'bluesky', accountId: 'did:plc:abc123', postId: 'at://did:plc:abc123/app.bsky.feed.post/xyz789' },
      ]),
    ).toEqual([
      { provider: 'youtube', url: 'https://www.youtube.com/watch?v=abc123', accountId: 'ch1' },
      { provider: 'bluesky', url: 'https://bsky.app/profile/did:plc:abc123/post/xyz789', accountId: 'did:plc:abc123' },
    ]);
  });

  it('uses the 3Speak permalink as-is', () => {
    expect(
      resolvePublishLinks([
        { provider: '3speak', permalink: 'https://3speak.tv/watch?v=alice/my-video' },
      ]),
    ).toEqual([
      { provider: '3speak', url: 'https://3speak.tv/watch?v=alice/my-video' },
    ]);
  });

  it('omits a 3Speak entry with only a video id (no URL can be derived from it)', () => {
    expect(resolvePublishLinks([{ provider: '3speak', postId: 'video-1' }])).toEqual([]);
  });

  it('derives the public Bluesky URL from the at:// record URI', () => {
    expect(
      resolvePublishLinks([
        { provider: 'bluesky', postId: 'at://did:plc:abc123/app.bsky.feed.post/xyz789' },
      ]),
    ).toEqual([
      { provider: 'bluesky', url: 'https://bsky.app/profile/did:plc:abc123/post/xyz789' },
    ]);
  });

  it('derives a LinkedIn feed URL from the share URN', () => {
    expect(
      resolvePublishLinks([{ provider: 'linkedin', postId: 'urn:li:share:12345' }]),
    ).toEqual([
      { provider: 'linkedin', url: 'https://www.linkedin.com/feed/update/urn:li:share:12345' },
    ]);
  });

  it('uses the Tumblr permalink built from the blog name and returned post id', () => {
    expect(
      resolvePublishLinks([
        {
          provider: 'tumblr',
          accountId: 'uuid-1',
          postId: '987654',
          permalink: 'https://alpha.tumblr.com/post/987654',
        },
      ]),
    ).toEqual([
      {
        provider: 'tumblr',
        url: 'https://alpha.tumblr.com/post/987654',
        accountId: 'uuid-1',
      },
    ]);
  });

  it('prefers the WordPress post permalink over the uploaded media source URL', () => {
    expect(
      resolvePublishLinks([
        {
          provider: 'wordpress',
          accountId: 'site:1',
          permalink: 'https://example.com/blog/hello-world/',
          videoUrl: 'https://example.com/wp-content/uploads/photo.jpg',
        },
      ]),
    ).toEqual([
      {
        provider: 'wordpress',
        url: 'https://example.com/blog/hello-world/',
        accountId: 'site:1',
      },
    ]);
    expect(resolvePublishLinks([{ provider: 'wordpress', postId: '55' }])).toEqual([]);
  });

  it('keeps preferring videoUrl over permalink for providers other than WordPress', () => {
    expect(
      resolvePublishLinks([
        {
          provider: 'youtube',
          accountId: 'UC1',
          videoUrl: 'https://www.youtube.com/watch?v=abc123',
          permalink: 'https://example.com/youtube-post',
        },
      ]),
    ).toEqual([
      {
        provider: 'youtube',
        url: 'https://www.youtube.com/watch?v=abc123',
        accountId: 'UC1',
      },
    ]);
  });

  it('does not invent a Tumblr link when only the post id is present', () => {
    expect(resolvePublishLinks([{ provider: 'tumblr', postId: '987654' }])).toEqual([]);
  });

  it('omits a provider with neither a URL nor an id', () => {
    expect(resolvePublishLinks([{ provider: 'linkedin' }])).toEqual([]);
  });

  it('yields no link for a failed provider entry', () => {
    expect(
      resolvePublishLinks([
        {
          provider: 'youtube',
          status: 'failed',
          videoUrl: 'https://www.youtube.com/watch?v=abc123',
        },
        {
          provider: 'bluesky',
          status: 'published',
          postId: 'at://did:plc:abc123/app.bsky.feed.post/xyz789',
        },
      ]),
    ).toEqual([
      { provider: 'bluesky', url: 'https://bsky.app/profile/did:plc:abc123/post/xyz789' },
    ]);
  });

  it('ignores an unknown provider', () => {
    expect(resolvePublishLinks([{ provider: 'tiktok', postId: 'x' }])).toEqual([]);
  });

  it('returns no links for a non-array payload', () => {
    expect(resolvePublishLinks(null)).toEqual([]);
    expect(resolvePublishLinks('nope')).toEqual([]);
    expect(resolvePublishLinks(undefined)).toEqual([]);
  });

  it('ignores entries whose fields are not strings', () => {
    expect(resolvePublishLinks([{ provider: 'youtube', videoUrl: 42 }])).toEqual([]);
    expect(resolvePublishLinks([{ provider: 7, videoUrl: 'https://x.test' }])).toEqual([]);
  });

  it('drops a non-https URL', () => {
    expect(
      resolvePublishLinks([{ provider: 'youtube', videoUrl: 'javascript:alert(1)' }]),
    ).toEqual([]);
    expect(
      resolvePublishLinks([{ provider: 'instagram', permalink: 'http://evil.test/p' }]),
    ).toEqual([]);
  });

  it('derives a Bluesky URL only from a well-formed at:// record URI', () => {
    expect(resolvePublishLinks([{ provider: 'bluesky', postId: 'not-a-uri' }])).toEqual([]);
    expect(resolvePublishLinks([{ provider: 'bluesky', postId: 'at://did/app.bsky.feed.post/' }])).toEqual([]);
  });

  it('uses the Blogger permalink as-is and never derives a URL from a Blogger post id', () => {
    expect(
      resolvePublishLinks([
        {
          provider: 'blogger',
          accountId: '101',
          postId: 'post-42',
          permalink: 'https://porto.blogspot.com/2026/12/porto-notes.html',
          videoUrl: 'https://porto.blogspot.com/2026/12/porto-notes.html',
        },
      ]),
    ).toEqual([
      {
        provider: 'blogger',
        url: 'https://porto.blogspot.com/2026/12/porto-notes.html',
        accountId: '101',
      },
    ]);
    expect(
      resolvePublishLinks([
        { provider: 'blogger', accountId: '101', permalink: 'https://porto.blogspot.com/2026/12/p.html' },
      ]),
    ).toEqual([{ provider: 'blogger', url: 'https://porto.blogspot.com/2026/12/p.html', accountId: '101' }]);
    expect(resolvePublishLinks([{ provider: 'blogger', accountId: '101', postId: '42' }])).toEqual([]);
    expect(
      resolvePublishLinks([{ provider: 'blogger', permalink: 'http://porto.blogspot.com/p.html' }]),
    ).toEqual([]);
  });

  it('uses the Dev.to article url as-is and drops a non-https one', () => {
    expect(
      resolvePublishLinks([
        { provider: 'devto', accountId: '42', postId: '987', permalink: 'https://dev.to/alice/my-article-2j5' },
      ]),
    ).toEqual([
      { provider: 'devto', url: 'https://dev.to/alice/my-article-2j5', accountId: '42' },
    ]);
    expect(
      resolvePublishLinks([{ provider: 'devto', permalink: 'javascript:alert(1)' }]),
    ).toEqual([]);
  });

  it('lists every published provider, one entry each', () => {
    expect(
      resolvePublishLinks([
        { provider: 'youtube', videoUrl: 'https://www.youtube.com/watch?v=a' },
        { provider: 'instagram', permalink: 'https://www.instagram.com/p/b/' },
        { provider: 'bluesky', postId: 'at://did:plc:x/app.bsky.feed.post/c' },
        { provider: 'linkedin', postId: 'urn:li:share:9' },
      ]),
    ).toHaveLength(4);
  });
});
