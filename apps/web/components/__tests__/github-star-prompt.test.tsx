import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import GithubStarPrompt, { GITHUB_STAR_SEEN_KEY } from '@/components/github-star-prompt';
import { GITHUB_URL } from '@/lib/public-links';

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string) => key;
  return { useI18n: () => ({ t }) };
});

const mockLogClientError = vi.fn();
vi.mock('@/lib/client-logger', () => ({
  logClientError: (...args: unknown[]) => mockLogClientError(...args),
}));

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('components/github-star-prompt', () => {
  it('asks a first-time visitor for a star, linking to the repository', () => {
    render(<GithubStarPrompt />);
    expect(screen.getByRole('dialog')).toHaveTextContent('githubStar.title');
    const link = screen.getByRole('link', { name: 'githubStar.star' });
    expect(link).toHaveAttribute('href', GITHUB_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
  });

  it.each([
    ['button', 'githubStar.later'],
    ['link', 'githubStar.star'],
    ['button', 'Close'],
  ])('closes on the %s "%s" and never comes back', (role, name) => {
    render(<GithubStarPrompt />);
    fireEvent.click(screen.getByRole(role, { name }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(GITHUB_STAR_SEEN_KEY)).toBe('1');
    cleanup();
    render(<GithubStarPrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('stays closed and logs when storage cannot be read', () => {
    const failure = new Error('blocked token=abc123secret');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw failure;
    });
    render(<GithubStarPrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockLogClientError).toHaveBeenCalledWith('[github-star] seen-flag read failed', 'blocked token=[redacted]');
  });

  it('still closes and logs when storage cannot be written', () => {
    const failure = new Error('full');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw failure;
    });
    render(<GithubStarPrompt />);
    fireEvent.click(screen.getByRole('button', { name: 'githubStar.later' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockLogClientError).toHaveBeenCalledWith('[github-star] seen-flag write failed', 'full');
  });
});
