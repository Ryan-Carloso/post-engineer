import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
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

const POST_AT = '2026-12-28T18:00:00.000Z';

function coverage(boundProviders: string[], providersAtSameTime: string[] = [], pinterestHasBoard = false) {
  return {
    data: {
      success: true as const,
      boundProviders: boundProviders as never,
      recentProviders: [] as never,
      providersAtSameTime: providersAtSameTime as never,
      pinterestHasBoard,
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
      <PostCoverageWarning personaId="p1" postProviders={['youtube']} mediaKind="video" postAt={POST_AT} />,
    );
    expect(screen.getByTestId('post-coverage-warning')).toBeInTheDocument();
    expect(screen.getByTestId('post-coverage-warning').className).toContain('bg-warning-soft');
    expect(screen.getByTestId('post-coverage-warning').className).toContain('ring-warning/30');
    expect(screen.getByText('posts.coverageTitle')).toBeInTheDocument();
    expect(screen.getByText('posts.coverageHint')).toBeInTheDocument();
    const chip = screen.getByTestId('coverage-gap-bluesky');
    expect(chip).toHaveTextContent('accounts.blueskyLabel');
    expect(chip).toHaveTextContent('posts.coverageNotPosted');
    expect(chip.className).toContain('text-warning');
    expect(within(chip).getByRole('img', { name: 'bluesky' })).toBeInTheDocument();
    expect(screen.queryByTestId('coverage-gap-youtube')).toBeNull();
  });

  it.each(['failed', 'expired'])('renders nothing on a %s post, where every network is missing', (status) => {
    mockQuery.mockReturnValue(coverage(['instagram', 'facebook', 'pinterest']));
    const { container } = render(
      <PostCoverageWarning personaId="p1" postProviders={['instagram', 'facebook']} mediaKind="image" postAt={POST_AT} status={status} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when the post covers every bound compatible network', () => {
    mockQuery.mockReturnValue(coverage(['youtube', 'bluesky']));
    const { container } = render(
      <PostCoverageWarning personaId="p1" postProviders={['youtube', 'bluesky']} mediaKind="video" postAt={POST_AT} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for a bound network incompatible with the media kind', () => {
    mockQuery.mockReturnValue(coverage(['youtube', 'blogger']));
    const { container } = render(
      <PostCoverageWarning personaId="p1" postProviders={['youtube']} mediaKind="video" postAt={POST_AT} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the no-board reason next to Pinterest', () => {
    mockQuery.mockReturnValue(coverage(['youtube', 'pinterest']));
    render(
      <PostCoverageWarning personaId="p1" postProviders={['youtube']} mediaKind="video" postAt={POST_AT} />,
    );
    expect(screen.getByTestId('coverage-gap-pinterest')).toHaveTextContent('posts.coverageNoBoard');
  });

  it('drops the no-board reason once the Pinterest account has a default board', () => {
    mockQuery.mockReturnValue(coverage(['youtube', 'pinterest'], [], true));
    render(<PostCoverageWarning personaId="p1" postProviders={['youtube']} mediaKind="video" postAt={POST_AT} />);
    expect(screen.getByTestId('coverage-gap-pinterest')).not.toHaveTextContent('posts.coverageNoBoard');
  });

  it('stays quiet about a network that another post covered at the same time', () => {
    mockQuery.mockReturnValue(coverage(['youtube', 'mastodon', 'bluesky'], ['mastodon']));
    render(<PostCoverageWarning personaId="p1" postProviders={['youtube']} mediaKind="video" postAt={POST_AT} />);
    expect(mockQuery).toHaveBeenCalledWith('p1', POST_AT);
    expect(screen.queryByTestId('coverage-gap-mastodon')).toBeNull();
    expect(screen.getByTestId('coverage-gap-bluesky')).toBeInTheDocument();
  });

  it('renders nothing when the coverage read failed', () => {
    mockQuery.mockReturnValue({ data: { success: false, error: 'status 500' } });
    const { container } = render(
      <PostCoverageWarning personaId="p1" postProviders={[]} mediaKind="video" postAt={POST_AT} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing without a media kind', () => {
    mockQuery.mockReturnValue(coverage(['bluesky']));
    const { container } = render(
      <PostCoverageWarning personaId="p1" postProviders={[]} mediaKind={null} postAt={POST_AT} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing without a persona or while coverage is loading', () => {
    mockQuery.mockReturnValue({ data: undefined });
    const { container } = render(
      <PostCoverageWarning personaId="p1" postProviders={[]} mediaKind="video" postAt={POST_AT} />,
    );
    expect(container).toBeEmptyDOMElement();
    const second = render(
      <PostCoverageWarning personaId={null} postProviders={[]} mediaKind="video" postAt={POST_AT} />,
    );
    expect(second.container).toBeEmptyDOMElement();
  });
});
