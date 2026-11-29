import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { PublishLink } from '@/lib/publish-links';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string | number>) => `${key}|${String(vars?.provider ?? '')}`,
    locale: 'en',
    setLocale: vi.fn(),
  }),
}));

import { PublishedEmbed } from '../published-embed';

const YOUTUBE: PublishLink = { provider: 'youtube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' };

describe('PublishedEmbed', () => {
  it('frames the published YouTube video when the local file is gone', () => {
    render(<PublishedEmbed links={[YOUTUBE]} />);
    const frame = screen.getByTitle('posts.publishedEmbedTitle|YouTube');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame).toHaveAttribute('src', 'https://www.youtube.com/embed/dQw4w9WgXcQ');
    expect(frame).toHaveAttribute('loading', 'lazy');
    expect(frame).toHaveAttribute(
      'sandbox',
      'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-presentation',
    );
    expect(screen.getByText('posts.publishedEmbedHint|YouTube')).toBeInTheDocument();
  });

  it('renders nothing when no published network can be framed', () => {
    const { container } = render(
      <PublishedEmbed links={[{ provider: 'bluesky', url: 'https://bsky.app/profile/did:plc:a/post/abc' }]} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing before any network published', () => {
    const { container } = render(<PublishedEmbed links={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('picks the first embeddable network when several published', () => {
    render(
      <PublishedEmbed
        links={[
          { provider: 'instagram', url: 'https://www.instagram.com/p/Cabc123/' },
          YOUTUBE,
        ]}
      />,
    );
    expect(screen.getByTitle('posts.publishedEmbedTitle|YouTube')).toHaveAttribute(
      'src',
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
    );
  });
});
