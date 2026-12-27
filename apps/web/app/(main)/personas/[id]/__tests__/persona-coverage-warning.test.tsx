import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PersonaCoverageWarning } from '../persona-coverage-warning';
import { usePersonaCoverageQuery } from '@/lib/persona-coverage-query';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string>) => {
      if (vars?.networks) return `${key}|${vars.networks}`;
      if (vars?.provider) return `${key}|${vars.provider}`;
      return key;
    },
    locale: 'pt',
    setLocale: vi.fn(),
  }),
}));

vi.mock('@/lib/persona-coverage-query', () => ({
  usePersonaCoverageQuery: vi.fn(),
}));

const mockQuery = vi.mocked(usePersonaCoverageQuery);

beforeEach(() => {
  mockQuery.mockReset();
});

describe('PersonaCoverageWarning', () => {
  it('names the bound networks with no posts in the last 7 days', () => {
    mockQuery.mockReturnValue({
      data: {
        success: true,
        boundProviders: ['youtube', 'blogger', 'tumblr'],
        recentProviders: ['youtube'],
        pinterestHasBoard: true,
        gaps: [
          { provider: 'tumblr', reason: null },
          { provider: 'blogger', reason: null },
        ],
      },
    });
    render(<PersonaCoverageWarning personaId="p1" />);
    const warning = screen.getByTestId('persona-coverage-warning');
    expect(warning).toHaveTextContent('personaKit.coverageIdle');
    expect(warning).toHaveTextContent('accounts.tumblrLabel');
    expect(warning).toHaveTextContent('accounts.bloggerLabel');
    expect(warning).not.toHaveTextContent('accounts.youtubeLabel');
  });

  it('renders nothing when every bound network posted recently', () => {
    mockQuery.mockReturnValue({
      data: {
        success: true,
        boundProviders: ['youtube'],
        recentProviders: ['youtube'],
        pinterestHasBoard: true,
        gaps: [],
      },
    });
    const { container } = render(<PersonaCoverageWarning personaId="p1" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the no-board reason for an idle Pinterest', () => {
    mockQuery.mockReturnValue({
      data: {
        success: true,
        boundProviders: ['pinterest'],
        recentProviders: [],
        pinterestHasBoard: false,
        gaps: [{ provider: 'pinterest', reason: 'no-board' }],
      },
    });
    render(<PersonaCoverageWarning personaId="p1" />);
    expect(screen.getByTestId('coverage-gap-pinterest')).toHaveTextContent('personaKit.coverageNoBoard');
  });
});
