import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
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
  it('shows the YouTube thumbnail facade first and loads the iframe on click', () => {
    render(<PublishedEmbed links={[YOUTUBE]} />);
    const poster = screen.getByRole('img', { name: 'posts.youtubeThumbnailTitle|' });
    expect(poster).toHaveAttribute('src', expect.stringContaining('i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'));
    expect(screen.queryByTitle('posts.publishedEmbedTitle|YouTube')).not.toBeInTheDocument();
    expect(screen.queryByText(/publishedEmbedHint/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'posts.playVideo|' }));

    const frame = screen.getByTitle('posts.publishedEmbedTitle|YouTube');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame).toHaveAttribute('src', 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1');
    expect(frame).toHaveAttribute(
      'sandbox',
      'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-presentation',
    );
    expect(screen.getByRole('link', { name: 'posts.openOnProvider|YouTube' })).toHaveAttribute('href', YOUTUBE.url);
  });

  it('prefers the custom thumbnail and falls back to the provider thumbnail when it fails', () => {
    render(<PublishedEmbed links={[YOUTUBE]} thumbnailUrl="https://cdn.example/custom.jpg" />);
    const poster = screen.getByRole('img', { name: 'posts.youtubeThumbnailTitle|' });
    expect(poster).toHaveAttribute('src', expect.stringContaining('cdn.example/custom.jpg'));
    fireEvent.error(poster);
    expect(screen.getByRole('img', { name: 'posts.youtubeThumbnailTitle|' })).toHaveAttribute(
      'src',
      expect.stringContaining('i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'),
    );
  });

  it('falls back to thumbnail plus provider link when the embed never loads', () => {
    vi.useFakeTimers();
    try {
      render(<PublishedEmbed links={[YOUTUBE]} />);
      fireEvent.click(screen.getByRole('button', { name: 'posts.playVideo|' }));
      act(() => { vi.advanceTimersByTime(10_000); });
      expect(screen.queryByTitle('posts.publishedEmbedTitle|YouTube')).not.toBeInTheDocument();
      expect(screen.getByRole('img', { name: 'posts.youtubeThumbnailTitle|' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'posts.openOnProvider|YouTube' })).toHaveAttribute('href', YOUTUBE.url);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the embed when it loads before the timeout', () => {
    vi.useFakeTimers();
    try {
      render(<PublishedEmbed links={[YOUTUBE]} />);
      fireEvent.click(screen.getByRole('button', { name: 'posts.playVideo|' }));
      fireEvent.load(screen.getByTitle('posts.publishedEmbedTitle|YouTube'));
      act(() => { vi.advanceTimersByTime(20_000); });
      expect(screen.getByTitle('posts.publishedEmbedTitle|YouTube')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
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

  it('loads the iframe when both thumbnails fail', () => {
    render(<PublishedEmbed links={[YOUTUBE]} thumbnailUrl="https://cdn.example/custom.jpg" />);
    fireEvent.error(screen.getByRole('img', { name: 'posts.youtubeThumbnailTitle|' }));
    fireEvent.error(screen.getByRole('img', { name: 'posts.youtubeThumbnailTitle|' }));
    expect(screen.getByTitle('posts.publishedEmbedTitle|YouTube')).toBeInTheDocument();
  });

  it('shows the provider link panel when a posterless embed never loads', () => {
    vi.useFakeTimers();
    try {
      render(<PublishedEmbed links={[{ provider: 'instagram', url: 'https://www.instagram.com/p/Cabc123/' }]} />);
      const frame = screen.getByTitle('posts.publishedEmbedTitle|Instagram');
      expect(frame).toHaveAttribute('src', expect.stringContaining('instagram.com/p/Cabc123/embed'));
      act(() => { vi.advanceTimersByTime(10_000); });
      expect(screen.queryByTitle('posts.publishedEmbedTitle|Instagram')).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'posts.openOnProvider|Instagram' })).toHaveAttribute(
        'href',
        'https://www.instagram.com/p/Cabc123/',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses a custom thumbnail facade for a non-YouTube embed', () => {
    render(
      <PublishedEmbed
        links={[{ provider: 'instagram', url: 'https://www.instagram.com/p/Cabc123/' }]}
        thumbnailUrl="https://cdn.example/custom.jpg"
      />,
    );
    expect(screen.getByRole('img', { name: 'posts.youtubeThumbnailTitle|' })).toHaveAttribute(
      'src',
      expect.stringContaining('cdn.example/custom.jpg'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'posts.playVideo|' }));
    expect(screen.getByTitle('posts.publishedEmbedTitle|Instagram')).toBeInTheDocument();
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
    fireEvent.click(screen.getByRole('button', { name: 'posts.playVideo|' }));
    expect(screen.getByTitle('posts.publishedEmbedTitle|YouTube')).toHaveAttribute(
      'src',
      'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=1',
    );
  });
});
