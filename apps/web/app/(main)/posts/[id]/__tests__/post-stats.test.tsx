import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string>) => (vars === undefined ? key : `${key} ${Object.values(vars).join(' ')}`),
    locale: 'en',
  }),
}));

import { PostStats } from '../post-stats';

const YOUTUBE = {
  postId: 'u1', personaId: null, provider: 'youtube' as const, accountId: 'ch1', externalId: 'vid-1',
  publishedAt: '2026-12-08T12:00:00.000Z', views: 900, likes: 3, comments: 0, saves: null,
  fetchedAt: '2026-12-10T12:00:00.000Z', viewsPerDay: 450,
};
const INSTAGRAM = { ...YOUTUBE, provider: 'instagram' as const, accountId: 'ig1', externalId: 'ig-1', views: 100, likes: null, saves: 7, viewsPerDay: 50 };

describe('PostStats', () => {
  it('shows only the counts the network reported, with the pace and the read time', () => {
    render(<PostStats live={[YOUTUBE]} />);
    const strip = screen.getByTestId('post-stats');
    expect(strip).toHaveTextContent('posts.metricsViews900');
    expect(strip).toHaveTextContent('posts.metricsLikes3');
    expect(strip).toHaveTextContent('posts.metricsComments0');
    expect(strip).not.toHaveTextContent('posts.metricsSaves');
    expect(strip).toHaveTextContent('posts.metricsLivePerDay 450');
    expect(strip).toHaveTextContent(/posts\.metricsLiveRead Dec 10, 2026/);
  });

  it('adds up every account and leaves the read time to the per-account list', () => {
    render(<PostStats live={[YOUTUBE, INSTAGRAM]} />);
    const strip = screen.getByTestId('post-stats');
    expect(strip).toHaveTextContent('posts.metricsViews1K');
    expect(strip).toHaveTextContent('posts.metricsLikes3');
    expect(strip).toHaveTextContent('posts.metricsSaves7');
    expect(strip).toHaveTextContent('posts.metricsLivePerDay 500');
    expect(strip).not.toHaveTextContent('posts.metricsLiveRead');
  });

  it('renders nothing before any view count was read', () => {
    const { container } = render(<PostStats live={[{ ...YOUTUBE, views: null, fetchedAt: null }]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
