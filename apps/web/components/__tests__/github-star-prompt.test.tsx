import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import GithubStarPrompt, {
  GITHUB_STAR_PENDING_KEY,
  GITHUB_STAR_SEEN_KEY,
  GITHUB_STAR_SEEN_METADATA_KEY,
  queueGithubStarPrompt,
} from '@/components/github-star-prompt';
import { GITHUB_URL } from '@/lib/public-links';

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string) => key;
  return { useI18n: () => ({ t }) };
});

const mockLogClientError = vi.fn();
vi.mock('@/lib/client-logger', () => ({
  logClientError: (...args: unknown[]) => mockLogClientError(...args),
}));

const mockTrackClientEvent = vi.fn();
vi.mock('@/lib/client-analytics', () => ({
  trackClientEvent: (...args: unknown[]) => mockTrackClientEvent(...args),
}));

const auth = vi.hoisted(() => ({
  getUser: vi.fn(),
  updateUser: vi.fn(),
}));
vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({ auth }),
}));

let mockPathname = '/personas';
vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}));

function mockAccountMetadata(metadata: Record<string, unknown>): void {
  auth.getUser.mockResolvedValue({ data: { user: { user_metadata: metadata } }, error: null });
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  mockPathname = '/personas';
  vi.clearAllMocks();
  mockAccountMetadata({});
  auth.updateUser.mockResolvedValue({ error: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('components/github-star-prompt', () => {
  it('stays hidden for an unseen visitor with nothing pending', async () => {
    render(<GithubStarPrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(auth.getUser).not.toHaveBeenCalled();
    expect(mockTrackClientEvent).not.toHaveBeenCalled();
  });

  it('asks for a star once a prompt is pending, linking to the repository', async () => {
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    render(<GithubStarPrompt />);
    expect(await screen.findByRole('dialog')).toHaveTextContent('githubStar.title');
    const link = screen.getByRole('link', { name: 'githubStar.star' });
    expect(link).toHaveAttribute('href', GITHUB_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer');
    expect(window.sessionStorage.getItem(GITHUB_STAR_PENDING_KEY)).toBeNull();
  });

  it('marks seen locally and on the account at show time, and records the shown event once', async () => {
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    const { rerender } = render(<GithubStarPrompt />);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(window.localStorage.getItem(GITHUB_STAR_SEEN_KEY)).toBe('1');
    await waitFor(() =>
      expect(auth.updateUser).toHaveBeenCalledWith({ data: { [GITHUB_STAR_SEEN_METADATA_KEY]: true } }),
    );
    rerender(<GithubStarPrompt />);
    expect(mockTrackClientEvent).toHaveBeenCalledTimes(1);
    expect(mockTrackClientEvent).toHaveBeenCalledWith('github_star_prompt_shown');
  });


  it('appears on the landing page after navigation queues it', async () => {
    mockPathname = '/persona';
    const { rerender } = render(<GithubStarPrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    queueGithubStarPrompt();
    mockPathname = '/personas/11111111-1111-4111-8111-111111111111';
    rerender(<GithubStarPrompt />);
    expect(await screen.findByRole('dialog')).toHaveTextContent('githubStar.title');
  });

  it('stays hidden when already seen locally, even with a prompt pending', async () => {
    window.localStorage.setItem(GITHUB_STAR_SEEN_KEY, '1');
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    render(<GithubStarPrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(auth.getUser).not.toHaveBeenCalled();
    expect(mockTrackClientEvent).not.toHaveBeenCalled();
  });

  it('stays hidden on a fresh browser when the account already saw it, and syncs the local flag', async () => {
    mockAccountMetadata({ [GITHUB_STAR_SEEN_METADATA_KEY]: true });
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    render(<GithubStarPrompt />);
    await waitFor(() => expect(window.localStorage.getItem(GITHUB_STAR_SEEN_KEY)).toBe('1'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(window.sessionStorage.getItem(GITHUB_STAR_PENDING_KEY)).toBeNull();
    expect(mockTrackClientEvent).not.toHaveBeenCalled();
  });

  it('never shows again after the persona is deleted and recreated', async () => {
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    render(<GithubStarPrompt />);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'githubStar.later' }));
    cleanup();
    window.localStorage.clear();
    mockAccountMetadata({ [GITHUB_STAR_SEEN_METADATA_KEY]: true });
    queueGithubStarPrompt();
    render(<GithubStarPrompt />);
    await waitFor(() => expect(window.localStorage.getItem(GITHUB_STAR_SEEN_KEY)).toBe('1'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockTrackClientEvent).toHaveBeenCalledTimes(2);
  });

  it('stays hidden and logs when the account cannot be read', async () => {
    auth.getUser.mockResolvedValue({
      data: { user: null },
      error: new Error('blocked token=<redacted>'),
    });
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    render(<GithubStarPrompt />);
    await waitFor(() =>
      expect(mockLogClientError).toHaveBeenCalledWith('[github-star] account read failed', 'blocked token=[redacted]'),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockTrackClientEvent).not.toHaveBeenCalled();
  });

  it('stays hidden and logs when the account check throws', async () => {
    auth.getUser.mockRejectedValue(new Error('blocked token=<redacted>'));
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    render(<GithubStarPrompt />);
    await waitFor(() =>
      expect(mockLogClientError).toHaveBeenCalledWith('[github-star] account check failed', 'blocked token=[redacted]'),
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockTrackClientEvent).not.toHaveBeenCalled();
  });

  it('stays hidden when there is no signed-in user', async () => {
    auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    render(<GithubStarPrompt />);
    await waitFor(() => expect(auth.getUser).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockTrackClientEvent).not.toHaveBeenCalled();
  });

  it.each([
    ['button', 'githubStar.later', 'dismissed'],
    ['link', 'githubStar.star', 'star'],
    ['button', 'Close', 'dismissed'],
  ])('closes on the %s "%s", records the %s action once and never comes back', async (role, name, action) => {
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    render(<GithubStarPrompt />);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole(role, { name }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(GITHUB_STAR_SEEN_KEY)).toBe('1');
    expect(window.sessionStorage.getItem(GITHUB_STAR_PENDING_KEY)).toBeNull();
    expect(mockTrackClientEvent).toHaveBeenCalledTimes(2);
    expect(mockTrackClientEvent).toHaveBeenLastCalledWith('github_star_prompt_action', { action });
    cleanup();
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    render(<GithubStarPrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockTrackClientEvent).toHaveBeenCalledTimes(2);
  });

  it('queues a pending prompt with the personas count in session storage', () => {
    queueGithubStarPrompt();
    expect(window.sessionStorage.getItem(GITHUB_STAR_PENDING_KEY)).toBe('1');
    expect(window.localStorage.getItem(GITHUB_STAR_PENDING_KEY)).toBeNull();
  });

  it('stays closed and logs when the seen flag cannot be read', () => {
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    const failure = new Error('blocked token=<redacted>');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw failure;
    });
    render(<GithubStarPrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockLogClientError).toHaveBeenCalledWith('[github-star] seen-flag read failed', 'blocked token=[redacted]');
  });

  it('stays closed and logs when the pending flag cannot be read', () => {
    const failure = new Error('blocked token=<redacted>');
    const realGetItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
      if (key === GITHUB_STAR_PENDING_KEY) throw failure;
      return realGetItem.call(this, key);
    });
    render(<GithubStarPrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockLogClientError).toHaveBeenCalledWith('[github-star] pending-flag read failed', 'blocked token=[redacted]');
  });

  it('stays closed when the pending value is not the queued flag', () => {
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, 'yes');
    render(<GithubStarPrompt />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(auth.getUser).not.toHaveBeenCalled();
  });

  it('still closes and logs when the seen flag cannot be written', async () => {
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    const failure = new Error('full');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw failure;
    });
    render(<GithubStarPrompt />);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'githubStar.later' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockLogClientError).toHaveBeenCalledWith('[github-star] seen-flag write failed', 'full');
  });

  it('still shows and logs when the pending flag cannot be cleared', async () => {
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    const failure = new Error('blocked token=<redacted>');
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw failure;
    });
    render(<GithubStarPrompt />);
    expect(await screen.findByRole('dialog')).toHaveTextContent('githubStar.title');
    expect(mockLogClientError).toHaveBeenCalledWith('[github-star] pending-flag clear failed', 'blocked token=[redacted]');
  });

  it('still shows and logs when the account seen flag cannot be written', async () => {
    auth.updateUser.mockResolvedValue({ error: new Error('blocked token=<redacted>') });
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    render(<GithubStarPrompt />);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() =>
      expect(mockLogClientError).toHaveBeenCalledWith(
        '[github-star] account seen-flag write failed',
        'blocked token=[redacted]',
      ),
    );
  });

  it('logs instead of throwing when the pending flag cannot be queued', () => {
    const failure = new Error('blocked token=<redacted>');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw failure;
    });
    expect(() => queueGithubStarPrompt()).not.toThrow();
    expect(mockLogClientError).toHaveBeenCalledWith('[github-star] pending-flag write failed', 'blocked token=[redacted]');
  });
});
