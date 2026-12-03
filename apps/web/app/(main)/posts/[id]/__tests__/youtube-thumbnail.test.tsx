import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { PublishLink } from '@/lib/publish-links';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string) => key,
    locale: 'en',
    setLocale: vi.fn(),
  }),
}));

import { YoutubeThumbnail } from '../youtube-thumbnail';

const YOUTUBE: PublishLink = { provider: 'youtube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' };

describe('YoutubeThumbnail', () => {
  it('shows the custom thumbnail while the post is still scheduled', () => {
    render(<YoutubeThumbnail customThumbnailUrl="https://signed.test/thumb.jpg" links={[]} />);
    const image = screen.getByAltText('posts.youtubeThumbnailTitle');
    expect(image).toHaveAttribute('src', 'https://signed.test/thumb.jpg');
    expect(screen.getByText('posts.youtubeThumbnailCustomHint')).toBeInTheDocument();
  });

  it('shows the YouTube thumbnail after the video was published', () => {
    render(<YoutubeThumbnail customThumbnailUrl={null} links={[YOUTUBE]} />);
    const image = screen.getByAltText('posts.youtubeThumbnailTitle');
    expect(image).toHaveAttribute('src', 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
    expect(screen.getByText('posts.youtubeThumbnailPublishedHint')).toBeInTheDocument();
  });

  it('prefers the custom thumbnail over the published one', () => {
    render(<YoutubeThumbnail customThumbnailUrl="https://signed.test/thumb.jpg" links={[YOUTUBE]} />);
    expect(screen.getByAltText('posts.youtubeThumbnailTitle')).toHaveAttribute('src', 'https://signed.test/thumb.jpg');
  });

  it('renders nothing without a custom thumbnail or a YouTube link', () => {
    const { container } = render(<YoutubeThumbnail customThumbnailUrl={null} links={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
