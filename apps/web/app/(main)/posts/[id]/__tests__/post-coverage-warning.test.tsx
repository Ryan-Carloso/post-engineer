import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PostCoverageWarning } from '../post-coverage-warning';
import { usePersonaCoverageQuery } from '@/lib/persona-coverage-query';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string>) => (vars?.provider ? `${key}|${vars.provider}` : key),
    locale: 'pt',
    setLocale: vi.fn(),
  }),
}));

vi.mock('@/lib/persona-coverage-query', () => ({
  usePersonaCoverageQuery: vi.fn(),
}));

const mockQuery = vi.mocked(usePersonaCoverageQuery);

function coverage(boundProviders: string[]) {
  return {
    data: {
      success: true as const,
      boundProviders: boundProviders as never,
      recentProviders: [] as never,
      pinterestHasBoard: false,
      gaps: [],
    },
  };
}

beforeEach(() => {
  mockQuery.mockReset();
});

describe('PostCoverageWarning', () => {
  it('shows a warning chip for a bound compatible network missing from the post', () => {
    mockQuery.mockReturnValue(coverage(['youtube', 'bluesky']));
    render(
      <PostCoverageWarning personaId="p1" postProviders={['youtube']} mediaKind="video" pinterestBoardId={null} />,
    );
    expect(screen.getByTestId('post-coverage-warning')).toBeInTheDocument();
    expect(screen.getByTestId('coverage-gap-bluesky')).toHaveTextContent('posts.coverageNotPosted');
    expect(screen.queryByTestId('coverage-gap-youtube')).toBeNull();
  });

  it('renders nothing when the post covers every bound compatible network', () => {
    mockQuery.mockReturnValue(coverage(['youtube', 'bluesky']));
    const { container } = render(
      <PostCoverageWarning personaId="p1" postProviders={['youtube', 'bluesky']} mediaKind="video" pinterestBoardId={null} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for a bound network incompatible with the media kind', () => {
    mockQuery.mockReturnValue(coverage(['youtube', 'blogger']));
    const { container } = render(
      <PostCoverageWarning personaId="p1" postProviders={['youtube']} mediaKind="video" pinterestBoardId={null} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the no-board reason next to Pinterest', () => {
    mockQuery.mockReturnValue(coverage(['youtube', 'pinterest']));
    render(
      <PostCoverageWarning personaId="p1" postProviders={['youtube']} mediaKind="video" pinterestBoardId={null} />,
    );
    expect(screen.getByTestId('coverage-gap-pinterest')).toHaveTextContent('posts.coverageNoBoard');
  });

  it('renders nothing without a persona or while coverage is loading', () => {
    mockQuery.mockReturnValue({ data: undefined });
    const { container } = render(
      <PostCoverageWarning personaId="p1" postProviders={[]} mediaKind="video" pinterestBoardId={null} />,
    );
    expect(container).toBeEmptyDOMElement();
    const second = render(
      <PostCoverageWarning personaId={null} postProviders={[]} mediaKind="video" pinterestBoardId={null} />,
    );
    expect(second.container).toBeEmptyDOMElement();
  });
});
