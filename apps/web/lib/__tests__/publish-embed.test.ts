import { describe, expect, it } from 'vitest';
import type { PublishProvider } from '../publish-links';
import { EMBED_FRAME_ORIGINS } from '../embed-frame-origins';
import { resolvePublishEmbed, youtubeThumbnailUrl } from '../publish-embed';

function link(provider: PublishProvider, url: string) {
  return { provider, url };
}

describe('resolvePublishEmbed', () => {
  it('embeds a YouTube watch, short and youtu.be link', () => {
    for (const url of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ',
    ]) {
      expect(resolvePublishEmbed([link('youtube', url)])).toEqual({
        provider: 'youtube',
        postUrl: url,
        embedUrl: 'https://www.youtube.com/embed/dQw4w9WgXcQ',
      });
    }
  });

  it('embeds an Instagram reel and photo post', () => {
    expect(resolvePublishEmbed([link('instagram', 'https://www.instagram.com/reel/Cabc123/')])?.embedUrl)
      .toBe('https://www.instagram.com/reel/Cabc123/embed/');
    expect(resolvePublishEmbed([link('instagram', 'https://www.instagram.com/p/Cabc123')])?.embedUrl)
      .toBe('https://www.instagram.com/p/Cabc123/embed/');
  });

  it('embeds a Facebook post through the post plugin', () => {
    const postUrl = 'https://www.facebook.com/111/videos/vid-1/';
    const embed = resolvePublishEmbed([link('facebook', postUrl)]);
    expect(embed?.provider).toBe('facebook');
    expect(embed?.embedUrl).toBe(
      `https://www.facebook.com/plugins/post.php?href=${encodeURIComponent(postUrl)}&show_text=false&width=734`,
    );
  });

  it('embeds a Threads post', () => {
    expect(resolvePublishEmbed([link('threads', 'https://www.threads.net/@ana/post/Cabc123/')])?.embedUrl)
      .toBe('https://www.threads.net/@ana/post/Cabc123/embed');
  });

  it('embeds a public Telegram channel post', () => {
    expect(resolvePublishEmbed([link('telegram', 'https://t.me/novidades/9')])?.embedUrl)
      .toBe('https://t.me/novidades/9?embed=1&discussion=0');
  });

  it('embeds a Rumble video and a 3Speak video', () => {
    expect(resolvePublishEmbed([link('rumble', 'https://rumble.com/v6abcde-titulo.html')])?.embedUrl)
      .toBe('https://rumble.com/embed/v6abcde/');
    expect(resolvePublishEmbed([link('3speak', 'https://3speak.tv/watch?v=alice/my-video')])?.embedUrl)
      .toBe('https://3speak.tv/embed?v=alice/my-video');
  });

  it('embeds a Pinterest pin and a LinkedIn update', () => {
    expect(resolvePublishEmbed([link('pinterest', 'https://www.pinterest.com/pin/123456789/')])?.embedUrl)
      .toBe('https://assets.pinterest.com/ext/embed.html?id=123456789');
    expect(resolvePublishEmbed([link('linkedin', 'https://www.linkedin.com/feed/update/urn:li:share:123/')])?.embedUrl)
      .toBe('https://www.linkedin.com/embed/feed/update/urn:li:share:123');
  });

  it('returns null when only providers without an embed published', () => {
    expect(resolvePublishEmbed([
      link('bluesky', 'https://bsky.app/profile/did:plc:a/post/abc'),
      link('fanvue', 'https://www.fanvue.com/p/abc'),
    ])).toBeNull();
  });

  it('returns null for an empty list', () => {
    expect(resolvePublishEmbed([])).toBeNull();
  });

  it('prefers the video network over a later photo network', () => {
    const embed = resolvePublishEmbed([
      link('instagram', 'https://www.instagram.com/p/Cabc123/'),
      link('youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    ]);
    expect(embed?.provider).toBe('youtube');
  });

  it('falls through to the next provider when the link cannot be embedded', () => {
    const embed = resolvePublishEmbed([
      link('youtube', 'https://www.youtube.com/@canal'),
      link('instagram', 'https://www.instagram.com/p/Cabc123/'),
    ]);
    expect(embed?.provider).toBe('instagram');
  });

  it('refuses a non-https link', () => {
    expect(resolvePublishEmbed([link('youtube', 'http://www.youtube.com/watch?v=dQw4w9WgXcQ')])).toBeNull();
  });

  it('refuses a look-alike host', () => {
    expect(resolvePublishEmbed([link('youtube', 'https://www.youtube.com.evil.test/watch?v=dQw4w9WgXcQ')])).toBeNull();
    expect(resolvePublishEmbed([link('pinterest', 'https://pinterest.com.evil.test/pin/123456789/')])).toBeNull();
  });

  it('builds the YouTube thumbnail url for watch, shorts and youtu.be links', () => {
    for (const url of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ',
    ]) {
      expect(youtubeThumbnailUrl([link('youtube', url)])).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
    }
  });

  it('returns no YouTube thumbnail without a valid YouTube video link', () => {
    expect(youtubeThumbnailUrl([])).toBeNull();
    expect(youtubeThumbnailUrl([link('instagram', 'https://www.instagram.com/p/Cabc123/')])).toBeNull();
    expect(youtubeThumbnailUrl([link('youtube', 'https://www.youtube.com/@canal')])).toBeNull();
    expect(youtubeThumbnailUrl([link('youtube', 'http://www.youtube.com/watch?v=dQw4w9WgXcQ')])).toBeNull();
    expect(youtubeThumbnailUrl([link('youtube', 'https://www.youtube.com.evil.test/watch?v=dQw4w9WgXcQ')])).toBeNull();
  });

  it('uses the first YouTube link when a post published to more than one YouTube account', () => {
    expect(
      youtubeThumbnailUrl([
        link('youtube', 'https://www.youtube.com/watch?v=AAAAAAAAAAA'),
        link('youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
      ]),
    ).toBe('https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg');
  });

  it('frames every embeddable provider from one https origin', () => {
    expect(EMBED_FRAME_ORIGINS).toEqual([
      'https://www.youtube.com',
      'https://www.instagram.com',
      'https://www.facebook.com',
      'https://www.threads.net',
      'https://t.me',
      'https://rumble.com',
      'https://3speak.tv',
      'https://assets.pinterest.com',
      'https://www.linkedin.com',
    ]);
  });
});
