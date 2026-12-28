import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { CoverageGapChips } from '../coverage-gap-chips';

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string>) => (vars?.provider ? `${key}|${vars.provider}` : key),
    locale: 'pt',
    setLocale: vi.fn(),
  }),
}));

describe('CoverageGapChips', () => {
  it('renders one chip per gap with the network label and icon', () => {
    render(
      <CoverageGapChips
        gaps={[
          { provider: 'bluesky', reason: null },
          { provider: 'tumblr', reason: null },
        ]}
        notPostedLabel="not posted"
        noBoardLabel="no board"
      />,
    );
    const bluesky = screen.getByTestId('coverage-gap-bluesky');
    expect(bluesky).toHaveTextContent('accounts.blueskyLabel');
    expect(bluesky).toHaveTextContent('not posted');
    expect(bluesky).not.toHaveTextContent('no board');
    expect(within(bluesky).getByRole('img', { name: 'bluesky' })).toBeInTheDocument();
    expect(screen.getByTestId('coverage-gap-tumblr')).toHaveTextContent('accounts.tumblrLabel');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('shows the no-board badge only for a Pinterest gap with that reason', () => {
    render(
      <CoverageGapChips
        gaps={[
          { provider: 'pinterest', reason: 'no-board' },
          { provider: 'mastodon', reason: null },
        ]}
        noBoardLabel="no board"
      />,
    );
    expect(screen.getByTestId('coverage-gap-pinterest')).toHaveTextContent('no board');
    expect(screen.getByTestId('coverage-gap-mastodon')).not.toHaveTextContent('no board');
  });

  it('omits the not-posted badge when no label is given', () => {
    render(<CoverageGapChips gaps={[{ provider: 'blogger', reason: null }]} noBoardLabel="no board" />);
    const chip = screen.getByTestId('coverage-gap-blogger');
    expect(chip).toHaveTextContent('accounts.bloggerLabel');
    expect(chip.textContent).not.toContain('not posted');
  });
});
