import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: React.ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ComponentProps<'img'>) => <img alt={alt} {...props} />,
}));

vi.mock('@/lib/client-analytics', () => ({
  trackClientEvent: vi.fn(),
}));

vi.mock('@/lib/account-card-telemetry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/account-card-telemetry')>();
  return {
    ...actual,
    reportAccountDisconnectFailed: vi.fn(),
    reportAccountCardDisplay: vi.fn(),
  };
});

vi.mock('@/lib/api', () => ({
  useYouTubeAccountsQuery: vi.fn(),
  useInstagramAccountsQuery: vi.fn(),
  useBlueskyAccountsQuery: vi.fn(),
  useLinkedinAccountsQuery: vi.fn(),
  useSocialAccountsQuery: vi.fn(),
  useThreadsAccountsQuery: vi.fn(),
  useFacebookAccountsQuery: vi.fn(),
  useThreespeakAccountsQuery: vi.fn(),
  useDisconnectAccountMutation: vi.fn(),
}));

vi.mock('@/lib/social-accounts-queries', () => ({
  useRumbleAccountsQuery: vi.fn(),
  useTelegramAccountsQuery: vi.fn(),
  useTumblrAccountsQuery: vi.fn(),
  useGhostAccountsQuery: vi.fn(),
  useWordpressAccountsQuery: vi.fn(),
  useBloggerAccountsQuery: vi.fn(),
  useDevtoAccountsQuery: vi.fn(),
  useMastodonAccountsQuery: vi.fn(),
  useHashnodeAccountsQuery: vi.fn(),
}));

vi.mock('@/lib/session-expiry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session-expiry')>();
  return {
    ...actual,
    notifyIfSessionExpired: vi.fn(),
  };
});

const mockStoreState = {
  selectedAccountIds: { youtube: [] as string[], instagram: [] as string[] },
  toggleSelectedAccount: vi.fn(),
};

vi.mock('@/lib/store', () => ({  useUploadStore: Object.assign(
  (selector?: (s: typeof mockStoreState) => unknown) =>
    selector ? selector(mockStoreState) : mockStoreState,
  {
    getState: vi.fn(() => mockStoreState),
  },
),
}));

vi.mock('@/lib/oauth/google-handler', () => ({
  useYouTubeOAuth: vi.fn(() => ({
    startOAuth: vi.fn().mockResolvedValue(undefined),
    isLoading: false,
    error: null,
  })),
}));

vi.mock('@/lib/oauth/instagram-handler', () => ({
  useInstagramOAuth: vi.fn(() => ({
    startOAuth: vi.fn().mockResolvedValue(undefined),
    isLoading: false,
    error: null,
  })),
}));

vi.mock('@/lib/oauth/threads-handler', () => ({
  useThreadsOAuth: vi.fn(),
}));
vi.mock('@/lib/oauth/facebook-handler', () => ({
  useFacebookOAuth: vi.fn(),
}));
vi.mock('@/lib/oauth/pinterest-handler', () => ({
  usePinterestOAuth: vi.fn(),
}));
vi.mock('@/lib/pinterest-accounts', () => ({
  usePinterestAccountsQuery: vi.fn(),
}));
vi.mock('@/lib/oauth/fanvue-handler', () => ({
  useFanvueOAuth: vi.fn(),
}));
vi.mock('@/lib/oauth/tumblr-handler', () => ({
  useTumblrOAuth: vi.fn(),
}));
vi.mock('@/lib/oauth/blogger-handler', () => ({
  useBloggerOAuth: vi.fn(() => ({
    startOAuth: vi.fn().mockResolvedValue(undefined),
    isLoading: false,
    error: null,
  })),
}));
vi.mock('@/lib/fanvue-accounts', () => ({
  useFanvueAccountsQuery: vi.fn(),
}));
vi.mock('@/lib/oauth/linkedin-handler', () => ({
  useLinkedInOAuth: vi.fn(() => ({
    startOAuth: vi.fn().mockResolvedValue(undefined),
    isLoading: false,
    error: null,
  })),
}));
vi.mock('@/lib/oauth/mastodon-handler', () => ({
  useMastodonOAuth: vi.fn(() => ({
    startOAuth: vi.fn().mockResolvedValue(true),
    isLoading: false,
    error: null,
  })),
}));

vi.mock('@/lib/ui', () => ({
  INPUT_CLASS: '',
  AccountsIcon: () => <span data-testid="icon-accounts" />,
  KeyIcon: () => <span data-testid="icon-key" />,
  SpinnerIcon: () => <span data-testid="icon-spinner" />,
}));

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string) => key;
  return {
    useI18n: () => ({ t, locale: 'pt', setLocale: vi.fn() }),
  };
});

vi.mock('@/components/account-card', () => ({
  default: ({ name, onSelect, onRemove, selected, showDisconnect, onDisconnect, type, storedDisplayName, labelOrigin, error, onReconnect }: {
    name: string;
    onSelect?: () => void;
    onRemove?: () => void;
    selected?: boolean;
    showDisconnect?: boolean;
    onDisconnect?: () => void;
    type?: string;
    storedDisplayName?: string;
    labelOrigin?: string;
    error?: boolean;
    onReconnect?: () => void;
  }) => (
    <div
      data-testid="account-card"
      data-provider={type ?? ''}
      data-label-origin={labelOrigin ?? ''}
      data-stored-display-name={storedDisplayName ?? ''}
    >
      <span>{name}</span>
      {onSelect && (
        <input
          type="checkbox"
          checked={selected}
          onChange={onSelect}
          data-testid="account-card-select"
        />
      )}
      {onRemove && (
        <button onClick={onRemove} data-testid="account-card-remove">remove</button>
      )}
      {error && onReconnect && (
        <button onClick={onReconnect} data-testid={`${type ?? 'account'}-reconnect-button`}>reconnect</button>
      )}
      {!(error && onReconnect) && showDisconnect && onDisconnect && (
        <button onClick={onDisconnect} data-testid={`${type ?? 'account'}-disconnect-button`}>disconnect</button>
      )}
    </div>
  ),
}));

import { AccountsSection } from '../accounts-section';
import { ProviderAccountsSection } from '../provider-accounts-section';
import { OAuthConfiguredProvider } from '@/lib/oauth-configured-context';
import { DIRECT_CONNECT_PROVIDERS, OAUTH_CONNECT_PROVIDERS, type OAuthConnectProvider } from '@/lib/contracts/providers';
import { reportAccountDisconnectFailed } from '@/lib/account-card-telemetry';
import { ACCOUNT_LIST_FAILED_EVENT } from '@/lib/account-display-diagnostics';
import { trackClientEvent } from '@/lib/client-analytics';
import { useYouTubeAccountsQuery, useInstagramAccountsQuery, useBlueskyAccountsQuery, useLinkedinAccountsQuery, useSocialAccountsQuery, useThreadsAccountsQuery, useFacebookAccountsQuery, useThreespeakAccountsQuery, useDisconnectAccountMutation } from '@/lib/api';
import { useBloggerAccountsQuery, useDevtoAccountsQuery, useGhostAccountsQuery, useHashnodeAccountsQuery, useMastodonAccountsQuery, useRumbleAccountsQuery, useTelegramAccountsQuery, useTumblrAccountsQuery, useWordpressAccountsQuery } from '@/lib/social-accounts-queries';
import { useYouTubeOAuth } from '@/lib/oauth/google-handler';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { useInstagramOAuth } from '@/lib/oauth/instagram-handler';
import { useLinkedInOAuth } from '@/lib/oauth/linkedin-handler';
import { useThreadsOAuth } from '@/lib/oauth/threads-handler';
import { useFacebookOAuth } from '@/lib/oauth/facebook-handler';
import { usePinterestOAuth } from '@/lib/oauth/pinterest-handler';
import { usePinterestAccountsQuery } from '@/lib/pinterest-accounts';
import { useFanvueOAuth } from '@/lib/oauth/fanvue-handler';
import { useMastodonOAuth } from '@/lib/oauth/mastodon-handler';
import { useFanvueAccountsQuery } from '@/lib/fanvue-accounts';
import { useTumblrOAuth } from '@/lib/oauth/tumblr-handler';

type AccountPick = 'broken' | 'healthy' | 'both';

function pickAccounts<Broken, Healthy>(which: AccountPick, broken: Broken, healthy: Healthy): (Broken | Healthy)[] {
  if (which === 'broken') return [broken];
  return which === 'healthy' ? [healthy] : [broken, healthy];
}

function createWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  Wrapper.displayName = 'AccountsWrapper';
  return Wrapper;
}

function failEveryAccountList(message: string): void {
  const failed = { data: undefined, isLoading: false, error: new Error(message), refetch: vi.fn() } as never;
  vi.mocked(useYouTubeAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useInstagramAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useBlueskyAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useLinkedinAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useThreadsAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useFacebookAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useThreespeakAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(usePinterestAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useFanvueAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useRumbleAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useTelegramAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useTumblrAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useGhostAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useWordpressAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useBloggerAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useDevtoAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useMastodonAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useHashnodeAccountsQuery, { partial: true }).mockReturnValue(failed);
  vi.mocked(useSocialAccountsQuery, { partial: true }).mockReturnValue(failed);
}

function listFailureEvents(): unknown[][] {
  return vi.mocked(trackClientEvent).mock.calls.filter((call) => call[0] === ACCOUNT_LIST_FAILED_EVENT);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(useYouTubeAccountsQuery, { partial: true }).mockReturnValue({
    data: { accounts: [], authenticated: true },
    isLoading: false,
  });
  vi.mocked(useInstagramAccountsQuery, { partial: true }).mockReturnValue({
    data: { accounts: [], authenticated: true },
    isLoading: false,
  });
  vi.mocked(useBlueskyAccountsQuery, { partial: true }).mockReturnValue({
    data: { accounts: [], authenticated: true },
    isLoading: false,
  });
  vi.mocked(useLinkedinAccountsQuery, { partial: true }).mockReturnValue({
    data: { accounts: [], authenticated: true },
    isLoading: false,
  });
  vi.mocked(useYouTubeOAuth).mockReturnValue({
    startOAuth: vi.fn().mockResolvedValue(undefined),
    isLoading: false,
    error: null,
  });
  vi.mocked(useInstagramOAuth).mockReturnValue({
    startOAuth: vi.fn().mockResolvedValue(undefined),
    isLoading: false,
    error: null,
  });
  vi.mocked(useThreadsAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useThreadsOAuth).mockReturnValue(threadsOAuth);
  vi.mocked(useFacebookAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useThreespeakAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useFacebookOAuth).mockReturnValue(facebookOAuth);
  vi.mocked(usePinterestAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(usePinterestOAuth).mockReturnValue(pinterestOAuth);
  vi.mocked(useFanvueAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useFanvueOAuth).mockReturnValue(fanvueOAuth);
  vi.mocked(useRumbleAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useTelegramAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useTumblrAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useTumblrOAuth).mockReturnValue(tumblrOAuth);
  vi.mocked(useGhostAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useWordpressAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useBloggerAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useDevtoAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useMastodonAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useHashnodeAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useMastodonOAuth).mockReturnValue({ startOAuth: vi.fn().mockResolvedValue(true), isLoading: false, error: null });
  vi.mocked(useSocialAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
  vi.mocked(useLinkedInOAuth).mockReturnValue({
    startOAuth: vi.fn().mockResolvedValue(undefined),
    isLoading: false,
    error: null,
  });
  vi.mocked(useDisconnectAccountMutation).mockReturnValue({
    mutateAsync: vi.fn().mockResolvedValue({ success: true }),
    isPending: false,
  } as never);
});

const threadsOAuth = { isLoading: false, error: null, startOAuth: vi.fn() } as unknown as ReturnType<typeof useThreadsOAuth>;
const facebookOAuth = { isLoading: false, error: null, startOAuth: vi.fn() } as unknown as ReturnType<typeof useFacebookOAuth>;
const pinterestOAuth = { isLoading: false, error: null, startOAuth: vi.fn() } as unknown as ReturnType<typeof usePinterestOAuth>;
const fanvueOAuth = { isLoading: false, error: null, startOAuth: vi.fn() } as unknown as ReturnType<typeof useFanvueOAuth>;
const tumblrOAuth = { isLoading: false, error: null, startOAuth: vi.fn() } as unknown as ReturnType<typeof useTumblrOAuth>;

describe('app/(main)/accounts/page — AccountsPage', () => {

  it('keeps the header and Meta notice on screen while accounts load, without drawing a skeleton', () => {
    vi.useFakeTimers();
    try {
      vi.mocked(useSocialAccountsQuery, { partial: true }).mockReturnValue({ data: undefined, isLoading: true, error: null, refetch: vi.fn() });
      render(<AccountsSection />, { wrapper: createWrapper() });
      expect(screen.getByTestId('accounts-refresh-profiles')).toBeInTheDocument();
      expect(screen.getByTestId('meta-restricted-notice')).toBeInTheDocument();
      expect(screen.queryByRole('status', { name: 'accounts.loading' })).toBeNull();
      expect(screen.queryAllByText('accounts.connectFirst')).toHaveLength(0);
      act(() => { vi.advanceTimersByTime(200); });
      expect(screen.getByRole('status', { name: 'accounts.loading' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('fades the sections in once the accounts arrive', () => {
    vi.mocked(useSocialAccountsQuery, { partial: true }).mockReturnValue({ data: undefined, isLoading: true, error: null, refetch: vi.fn() });
    const { container, rerender } = render(<AccountsSection />, { wrapper: createWrapper() });
    vi.mocked(useSocialAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts: [] }, isLoading: false, error: null, refetch: vi.fn() });
    rerender(<AccountsSection />);
    expect(screen.getAllByRole('button', { name: 'accounts.connectFirst' })).toHaveLength(19);
    expect(container.querySelector('#networks .animate-fade-in')).not.toBeNull();
  });

  it('shows the Meta restricted-access notice with a WhatsApp link', () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    const notice = screen.getByTestId('meta-restricted-notice');
    expect(notice).toBeTruthy();
    const titleEl = screen.getByText('accounts.metaRestrictedTitle');
    expect(titleEl).toHaveClass('text-warning');
    expect(titleEl.querySelector('a')).toBeNull();
    expect(notice).toHaveTextContent('accounts.metaRestrictedHint');
    expect(notice).toHaveTextContent('WhatsApp');
    expect(screen.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
      'href',
      expect.stringContaining('https://wa.me/351962248268'),
    );
  });

  it('shows the shared connection slot when YouTube has no accounts', () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.getAllByRole('button', { name: 'accounts.connectFirst' })).toHaveLength(19);
  });

  it('shows YouTube accounts list when authenticated with accounts', () => {
    vi.mocked(useYouTubeAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'youtube', recordId: 'r1', channelId: 'ch1', channelName: 'My Channel', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.getByText('My Channel')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'accounts.connectAnother' })).toBeInTheDocument();
    expect(screen.queryByTestId('account-card-remove')).not.toBeInTheDocument();
  });

  it('shows Instagram accounts list when authenticated with accounts', () => {
    vi.mocked(useInstagramAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'instagram', recordId: 'r1', igUserId: 'ig1', username: 'instauser', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.getByText('@instauser')).toBeTruthy();
    expect(screen.queryByTestId('account-card-remove')).not.toBeInTheDocument();
  });

  it('lists the connected networks first and the others under their own heading', () => {
    vi.mocked(useSocialAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'telegram', recordId: 't1', providerAccountId: '1', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
      isError: false,
      error: null,
      refetch: vi.fn(),
    });
    const { container } = render(<AccountsSection />, { wrapper: createWrapper() });
    const labels = Array.from(container.querySelectorAll('section[data-connected]'), (node) => node.textContent);
    expect(labels).toHaveLength(19);
    expect(labels[0]).toContain('accounts.telegramLabel');
    expect(labels[1]).toContain('accounts.youtubeLabel');
    const heading = screen.getByRole('heading', { name: 'accounts.availableTitle' });
    const [connected, firstAvailable] = container.querySelectorAll('section[data-connected]');
    expect(connected.compareDocumentPosition(heading)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(firstAvailable.compareDocumentPosition(heading)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
  });

  it('scrolls to the networks when the link asks for them', () => {
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => undefined);
    window.location.hash = '#networks';
    onTestFinished(() => {
      window.location.hash = '';
      scrollIntoView.mockRestore();
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('YouTube connect button calls startOAuth', async () => {
    const mockStartOAuth = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useYouTubeOAuth).mockReturnValue({
      startOAuth: mockStartOAuth,
      isLoading: false,
      error: null,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getAllByRole('button', { name: 'accounts.connectFirst' })[0]);
    await waitFor(() => expect(mockStartOAuth).toHaveBeenCalled());
  });

  it('Instagram connect button calls startOAuth', async () => {
    const mockStartOAuth = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useInstagramOAuth).mockReturnValue({
      startOAuth: mockStartOAuth,
      isLoading: false,
      error: null,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getAllByRole('button', { name: 'accounts.connectFirst' })[1]);
    await waitFor(() => expect(mockStartOAuth).toHaveBeenCalled());
  });

  it('shows OAuth error when present', () => {
    vi.mocked(useYouTubeOAuth).mockReturnValue({
      startOAuth: vi.fn(),
      isLoading: false,
      error: 'Some YouTube error',
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.getByText('Some YouTube error')).toBeTruthy();
  });

  it('shows LinkedIn OAuth error when present', () => {
    vi.mocked(useLinkedInOAuth).mockReturnValue({
      startOAuth: vi.fn(),
      isLoading: false,
      error: 'Some LinkedIn error',
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.getByText('Some LinkedIn error')).toBeTruthy();
  });

  it('LinkedIn connect button calls startOAuth', async () => {
    const mockStartOAuth = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useLinkedInOAuth).mockReturnValue({
      startOAuth: mockStartOAuth,
      isLoading: false,
      error: null,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getAllByRole('button', { name: 'accounts.connectFirst' })[3]);
    await waitFor(() => expect(mockStartOAuth).toHaveBeenCalled());
  });

  it('shows LinkedIn accounts list without member or org badges when authenticated', () => {
    vi.mocked(useLinkedinAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          {
            provider: 'linkedin',
            recordId: 'r1',
            providerAccountId: 'member-123',
            accountName: 'Ryan Carlos',
            accountMetadata: { kind: 'member', name: 'Ryan Carlos' },
            connectedAt: 0,
            lastUsed: 0,
          },
          {
            provider: 'linkedin',
            recordId: 'r2',
            providerAccountId: 'urn:li:organization:111',
            accountName: 'Company Inc',
            accountMetadata: { kind: 'organization', name: 'Company Inc' },
            connectedAt: 0,
            lastUsed: 0,
          },
        ],
      },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.getByText('Ryan Carlos')).toBeTruthy();
    expect(screen.getByText('Company Inc')).toBeTruthy();
    expect(screen.queryByText('accounts.memberBadge')).toBeNull();
    expect(screen.queryByText('accounts.pageBadge')).toBeNull();
  });

  it('disconnects a YouTube account after confirmation', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: true });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useYouTubeAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'youtube', recordId: 'r1', channelId: 'ch1', channelName: 'Ch1', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('youtube-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ providerAccountId: 'ch1' }));
    expect(useDisconnectAccountMutation).toHaveBeenCalledWith('youtube');
    expect(reportAccountDisconnectFailed).not.toHaveBeenCalled();
  });

  it('does not disconnect when the confirmation dialog is cancelled', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: true });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useYouTubeAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'youtube', recordId: 'r1', channelId: 'ch1', channelName: 'Ch1', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('youtube-disconnect-button'));
    expect(await screen.findByTestId('confirm-dialog')).toBeVisible();
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(reportAccountDisconnectFailed).not.toHaveBeenCalled();
  });

  it('shows an error message when disconnect throws', async () => {
    const mutateAsync = vi.fn().mockRejectedValue(new Error('db fail'));
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useYouTubeAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'youtube', recordId: 'r1', channelId: 'ch1', channelName: 'Ch1', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('youtube-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(screen.getByTestId('disconnect-error')).toBeInTheDocument());
    expect(screen.getByTestId('disconnect-error')).toHaveTextContent('accounts.disconnectError');
    expect(reportAccountDisconnectFailed).toHaveBeenCalledWith('youtube', 'threw');
  });

  it('emits one list-failure event when every section is mounted, and a second section adds none', () => {
    failEveryAccountList('list failed');
    const page = render(<AccountsSection />, { wrapper: createWrapper() });
    expect(listFailureEvents()).toEqual([
      [ACCOUNT_LIST_FAILED_EVENT, { message: 'list failed' }],
    ]);
    page.unmount();
    render(<AccountsSection />, { wrapper: createWrapper() });
    render(
      <ProviderAccountsSection
        provider="youtube"
        icon={<span />}
        labelKey="accounts.youtubeLabel"
        descriptionKey="accounts.youtubeDescription"
        query={{ data: undefined, isLoading: false, error: new Error('second section failed'), refetch: vi.fn() }}
        renderAccount={() => null}
        onConnect={() => {}}
      />,
    );
    expect(listFailureEvents()).toEqual([
      [ACCOUNT_LIST_FAILED_EVENT, { message: 'list failed' }],
    ]);
  });

  it('reports no list failure when the account list loads', () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(useSocialAccountsQuery).toHaveBeenCalled();
    expect(listFailureEvents()).toEqual([]);
  });

  it('leaves list reporting to the page when only a section query carries an error', () => {
    vi.mocked(useFacebookAccountsQuery, { partial: true }).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('section only failure'),
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(useFacebookAccountsQuery).toHaveBeenCalled();
    expect(listFailureEvents()).toEqual([]);
  });

  it('reports a later failure with a different message as its own event', () => {
    failEveryAccountList('first outage');
    const page = render(<AccountsSection />, { wrapper: createWrapper() });
    expect(listFailureEvents()).toHaveLength(1);
    failEveryAccountList('second outage');
    page.rerender(<AccountsSection />);
    expect(listFailureEvents()).toEqual([
      [ACCOUNT_LIST_FAILED_EVENT, { message: 'first outage' }],
      [ACCOUNT_LIST_FAILED_EVENT, { message: 'second outage' }],
    ]);
  });

  it('does not report the same failure again when the page is reopened', () => {
    failEveryAccountList('reopened outage');
    const page = render(<AccountsSection />, { wrapper: createWrapper() });
    expect(listFailureEvents()).toHaveLength(1);
    page.unmount();
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(listFailureEvents()).toEqual([
      [ACCOUNT_LIST_FAILED_EVENT, { message: 'reopened outage' }],
    ]);
  });

  it('selects an Instagram account with the instagram provider id', () => {
    vi.mocked(useInstagramAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'instagram', recordId: 'r1', igUserId: 'ig1', username: 'instauser', name: 'Insta Name', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('account-card-select'));
    expect(mockStoreState.toggleSelectedAccount).toHaveBeenCalledWith('instagram', 'ig1');
    expect(screen.getByTestId('account-card')).toHaveAttribute('data-stored-display-name', 'Insta Name');
  });

  it('shows a Bluesky display name over the handle when the row carries one', () => {
    vi.mocked(useBlueskyAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          { provider: 'bluesky', recordId: 'r1', did: 'did:plc:a', handle: 'a.bsky.social', displayName: 'Habit Loom', connectedAt: 0, lastUsed: 0 },
          { provider: 'bluesky', recordId: 'r2', did: 'did:plc:b', handle: 'b.bsky.social', connectedAt: 0, lastUsed: 0 },
        ],
      },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const cards = screen.getAllByTestId('account-card').filter((el) => el.getAttribute('data-provider') === 'bluesky');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByText('Habit Loom')).toBeTruthy();
    expect(within(cards[1]).getByText('b.bsky.social')).toBeTruthy();
  });

  it('shows an error message when the server reports failure', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: false });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useYouTubeAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'youtube', recordId: 'r1', channelId: 'ch1', channelName: 'Ch1', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('youtube-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(screen.getByTestId('disconnect-error')).toBeInTheDocument());
    expect(reportAccountDisconnectFailed).toHaveBeenCalledWith('youtube', 'rejected');
  });

  it('disconnects an Instagram account using its igUserId', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: true });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useInstagramAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'instagram', recordId: 'r1', igUserId: 'ig1', username: 'instauser', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('instagram-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ providerAccountId: 'ig1' }));
    expect(useDisconnectAccountMutation).toHaveBeenCalledWith('instagram');
  });

  it('renders the dialog copy and starts closed with empty fields', async () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.queryByTestId('bluesky-handle-input')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'accounts.connectFirst' })[2]);
    expect(await screen.findByTestId('bluesky-handle-input')).toBeTruthy();
    expect(screen.getByText('accounts.blueskyConnectTitle')).toBeTruthy();
    expect(screen.getByText('accounts.blueskyConnectHint')).toBeTruthy();
    expect(screen.getByText('accounts.blueskyHandleLabel')).toBeTruthy();
    expect(screen.getByText('accounts.blueskyPasswordLabel')).toBeTruthy();
    expect(screen.getByText('accounts.blueskyConnect')).toBeTruthy();
    expect(screen.getByText('accounts.blueskySecurityHint')).toBeTruthy();
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-labelledby', 'bluesky-dialog-title');
    expect(document.getElementById('bluesky-dialog-title')).toHaveTextContent('accounts.blueskyConnectTitle');
    expect(screen.getByTestId('bluesky-handle-input')).toHaveValue('');
    expect(screen.getByTestId('bluesky-password-input')).toHaveValue('');
  });

  it('closes the Bluesky dialog from its close button', async () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getAllByRole('button', { name: 'accounts.connectFirst' })[2]);
    expect(await screen.findByTestId('bluesky-handle-input')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'accounts.closeDialog' }));
    await waitFor(() => expect(screen.queryByTestId('bluesky-handle-input')).not.toBeInTheDocument());
  });

  async function submitBlueskyConnect(status: number, body: unknown): Promise<void> {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status, json: async () => body })));
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getAllByRole('button', { name: 'accounts.connectFirst' })[2]);
    fireEvent.change(await screen.findByTestId('bluesky-handle-input'), { target: { value: 'voce.bsky.social' } });
    fireEvent.change(screen.getByTestId('bluesky-password-input'), { target: { value: 'app-password' } });
    fireEvent.click(screen.getByTestId('bluesky-connect-button'));
    expect(await screen.findByTestId('bluesky-connect-error')).toBeInTheDocument();
  }


  it('bluesky connect dialog does NOT log the user out when the credential is rejected (422)', async () => {
    const notify = vi.mocked(notifyIfSessionExpired);
    notify.mockClear();
    await submitBlueskyConnect(422, { success: false, code: 'BLUESKY_CREDENTIAL_REJECTED' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(vi.mocked(notify).mock.calls[0][0]).toMatchObject({ status: 422 });
  });

  it('bluesky connect dialog reports a dead hub session (401) to the session-expiry handler', async () => {
    const notify = vi.mocked(notifyIfSessionExpired);
    notify.mockClear();
    await submitBlueskyConnect(401, { success: false, error: 'Authentication required.' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(vi.mocked(notify).mock.calls[0][0]).toMatchObject({ status: 401 });
  });

  it('disconnects a Bluesky account using its did', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: true });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useBlueskyAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'bluesky', recordId: 'r1', did: 'did:plc:abc', handle: 'voce.bsky.social', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('bluesky-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ providerAccountId: 'did:plc:abc' }));
    expect(useDisconnectAccountMutation).toHaveBeenCalledWith('bluesky');
  });

  it('disconnects a LinkedIn account using its providerAccountId', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: true });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useLinkedinAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [{ provider: 'linkedin', recordId: 'r1', providerAccountId: 'member-123', accountName: 'Ryan Carlos', accountMetadata: { kind: 'member', name: 'Ryan Carlos' }, connectedAt: 0, lastUsed: 0 }],
      },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('linkedin-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ providerAccountId: 'member-123' }));
    expect(useDisconnectAccountMutation).toHaveBeenCalledWith('linkedin');
  });

  it('reports the provider when Instagram, Bluesky, or LinkedIn disconnect throws', async () => {
    const mutateAsync = vi.fn().mockRejectedValue(new Error('db fail'));
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useInstagramAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'instagram', recordId: 'r1', igUserId: 'ig1', username: 'instauser', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    vi.mocked(useBlueskyAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'bluesky', recordId: 'r1', did: 'did:plc:abc', handle: 'voce.bsky.social', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    vi.mocked(useLinkedinAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [{ provider: 'linkedin', recordId: 'r1', providerAccountId: 'member-123', accountName: 'Ada', accountMetadata: { kind: 'member', name: 'Ada Lovelace' }, connectedAt: 0, lastUsed: 0 }],
      },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('instagram-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    fireEvent.click(screen.getByTestId('bluesky-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    fireEvent.click(screen.getByTestId('linkedin-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(reportAccountDisconnectFailed).toHaveBeenCalledWith('linkedin', 'threw'));
    expect(reportAccountDisconnectFailed).toHaveBeenCalledWith('instagram', 'threw');
    expect(reportAccountDisconnectFailed).toHaveBeenCalledWith('bluesky', 'threw');
  });

  it('passes LinkedIn stored and provider-id labels through to the card', () => {
    vi.mocked(useLinkedinAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          { provider: 'linkedin', recordId: 'r1', providerAccountId: 'member-1', accountName: 'Ada', accountMetadata: { kind: 'member', name: 'Ada Lovelace' }, connectedAt: 0, lastUsed: 0 },
          { provider: 'linkedin', recordId: 'r2', providerAccountId: 'urn:li:organization:9', accountName: '', connectedAt: 0, lastUsed: 0 },
        ],
      },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const cards = screen.getAllByTestId('account-card').filter((el) => el.getAttribute('data-provider') === 'linkedin');
    expect(cards[0]).toHaveAttribute('data-label-origin', 'stored');
    expect(cards[0]).toHaveAttribute('data-stored-display-name', 'Ada Lovelace');
    expect(cards[1]).toHaveAttribute('data-label-origin', 'provider_id');
    expect(cards[1]).toHaveAttribute('data-stored-display-name', '');
  });
});

describe('Threads accounts section', () => {
  it('renders the section with its localized copy and starts OAuth from its button', () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.getByText('accounts.threadsLabel')).toBeTruthy();
    expect(screen.getByText(/accounts\.threadsDescription/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'accounts.connectFirst' })[4]);
    expect(threadsOAuth.startOAuth).toHaveBeenCalledTimes(1);
  });

  it('lists a connected account by its handle', () => {
    vi.mocked(useThreadsAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'threads', recordId: 'r1', providerAccountId: '42', accountName: 'ana', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.getByText('ana')).toBeTruthy();
  });

  it('marks a Threads label as stored or as the provider id', () => {
    vi.mocked(useThreadsAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          { provider: 'threads', recordId: 'r1', providerAccountId: '42', accountName: 'ana', connectedAt: 0, lastUsed: 0 },
          { provider: 'threads', recordId: 'r2', providerAccountId: '99', accountName: null, connectedAt: 0, lastUsed: 0 },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const cards = screen.getAllByTestId('account-card').filter((el) => el.getAttribute('data-provider') === 'threads');
    expect(cards[0]).toHaveAttribute('data-label-origin', 'stored');
    expect(cards[1]).toHaveAttribute('data-label-origin', 'provider_id');
    expect(screen.getByText('99')).toBeTruthy();
  });

  it('reports a Threads disconnect failure for that provider', async () => {
    const mutateAsync = vi.fn().mockRejectedValue(new Error('db fail'));
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useThreadsAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'threads', recordId: 'r1', providerAccountId: '42', accountName: 'ana', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('threads-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(reportAccountDisconnectFailed).toHaveBeenCalledWith('threads', 'threw'));
  });
});

describe('Facebook Pages accounts section', () => {
  beforeEach(() => {
    vi.mocked(facebookOAuth.startOAuth).mockClear();
  });

  it('renders the section with its localized copy and starts OAuth from its button', () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.getByText('accounts.facebookLabel')).toBeTruthy();
    expect(screen.getByText(/accounts\.facebookDescription/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'accounts.connectFirst' })[5]);
    expect(facebookOAuth.startOAuth).toHaveBeenCalledTimes(1);
  });

  it('lists each connected Page, marking a stored name or the Page id', () => {
    vi.mocked(useFacebookAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          { provider: 'facebook', recordId: 'r1', providerAccountId: '111', accountName: 'My Page', connectedAt: 0, lastUsed: 0 },
          { provider: 'facebook', recordId: 'r2', providerAccountId: '222', accountName: null, connectedAt: 0, lastUsed: 0 },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const cards = screen.getAllByTestId('account-card').filter((el) => el.getAttribute('data-provider') === 'facebook');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveAttribute('data-label-origin', 'stored');
    expect(cards[1]).toHaveAttribute('data-label-origin', 'provider_id');
    expect(screen.getByText('My Page')).toBeTruthy();
    expect(screen.getByText('222')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'accounts.connectAnother' }).length).toBeGreaterThan(0);
  });

  it('disables the connect button while the OAuth popup is opening', () => {
    vi.mocked(useFacebookOAuth).mockReturnValue({ ...facebookOAuth, isLoading: true });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const button = screen.getAllByRole('button', { name: 'accounts.connectFirst' })[5] as HTMLButtonElement;
    expect(button).toBeDisabled();
  });

  it('reports a Facebook disconnect failure for that provider', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: false });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useFacebookAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'facebook', recordId: 'r1', providerAccountId: '111', accountName: 'My Page', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('facebook-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(reportAccountDisconnectFailed).toHaveBeenCalledWith('facebook', 'rejected'));
  });

  it('shows a 3Speak stored name over the Hive username when the row carries one', () => {
    vi.mocked(useThreespeakAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          { provider: '3speak', recordId: 'r1', providerAccountId: 'alice', accountName: 'Alice in Hive', connectedAt: 0, lastUsed: 0 },
          { provider: '3speak', recordId: 'r2', providerAccountId: 'bob', accountName: null, connectedAt: 0, lastUsed: 0 },
        ],
      },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const cards = screen.getAllByTestId('account-card').filter((el) => el.getAttribute('data-provider') === '3speak');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByText('Alice in Hive')).toBeTruthy();
    expect(within(cards[1]).getByText('bob')).toBeTruthy();
  });

  it('shows the RC regenerating badge only on a paused 3Speak account', () => {
    vi.mocked(useThreespeakAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          { provider: '3speak', recordId: 'r1', providerAccountId: 'projeto-europa', accountName: 'Projeto Europa', connectedAt: 0, lastUsed: 0, pausedReason: 'rc_quota' },
          { provider: '3speak', recordId: 'r2', providerAccountId: 'alice', accountName: 'Alice', connectedAt: 0, lastUsed: 0 },
        ],
      },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const badges = screen.getAllByTestId('threespeak-rc-quota-badge');
    expect(badges).toHaveLength(1);
    expect(badges[0]).toHaveTextContent('accounts.threespeakRcQuotaPaused');
  });

  it('disconnects a 3Speak account using its Hive username', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: true });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useThreespeakAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: '3speak', recordId: 'r1', providerAccountId: 'alice', accountName: 'Alice', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('3speak-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ providerAccountId: 'alice' }));
    expect(useDisconnectAccountMutation).toHaveBeenCalledWith('3speak');
  });

  async function submitThreespeakConnect(status: number, body: unknown): Promise<ReturnType<typeof vi.fn>> {
    const fetchMock = vi.fn(async () => ({ ok: false, status, json: async () => body }));
    vi.stubGlobal('fetch', fetchMock);
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(connectButton('3speak'));
    fireEvent.change(await screen.findByTestId('threespeak-handle-input'), { target: { value: 'alice' } });
    fireEvent.change(screen.getByTestId('threespeak-password-input'), { target: { value: '5K-posting-key' } });
    fireEvent.click(screen.getByTestId('threespeak-connect-button'));
    expect(await screen.findByTestId('threespeak-connect-error')).toBeInTheDocument();
    return fetchMock;
  }


  it('3speak connect dialog posts the username and posting key to /api/threespeak-connect', async () => {
    const fetchMock = await submitThreespeakConnect(422, { success: false, code: 'THREESPEAK_CREDENTIAL_REJECTED' });
    expect(fetchMock).toHaveBeenCalledWith('/api/threespeak-connect', expect.objectContaining({ method: 'POST' }));
    const sent = fetchMock.mock.calls[0][1].body as FormData;
    expect(sent.get('username')).toBe('alice');
    expect(sent.get('postingKey')).toBe('5K-posting-key');
    expect(screen.getByTestId('threespeak-connect-error')).toHaveTextContent('accounts.threespeakCredentialRejected');
  });

  it('3speak connect dialog shows the generic error when the failure is not a rejected credential', async () => {
    await submitThreespeakConnect(500, { success: false, error: 'boom' });
    expect(screen.getByTestId('threespeak-connect-error')).toHaveTextContent('accounts.threespeakConnectError');
  });

  it('3speak connect dialog closes and refetches on success', async () => {
    const refetch = vi.fn();
    vi.mocked(useThreespeakAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [] },
      isLoading: false,
      error: null,
      refetch,
    });
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, accountId: 'row-1', username: 'alice' }) }));
    vi.stubGlobal('fetch', fetchMock);
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(connectButton('3speak'));
    fireEvent.change(await screen.findByTestId('threespeak-handle-input'), { target: { value: 'alice' } });
    fireEvent.change(screen.getByTestId('threespeak-password-input'), { target: { value: '5K-posting-key' } });
    fireEvent.click(screen.getByTestId('threespeak-connect-button'));
    await waitFor(() => expect(screen.queryByTestId('threespeak-handle-input')).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith('/api/threespeak-connect', expect.objectContaining({ method: 'POST' }));
    expect(refetch).toHaveBeenCalled();
  });

  it('3speak connect dialog does not submit with empty fields', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }));
    vi.stubGlobal('fetch', fetchMock);
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(connectButton('3speak'));
    fireEvent.click(await screen.findByTestId('threespeak-connect-button'));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('3speak connect dialog does NOT log the user out when the credential is rejected (422)', async () => {
    const notify = vi.mocked(notifyIfSessionExpired);
    notify.mockClear();
    await submitThreespeakConnect(422, { success: false, code: 'THREESPEAK_CREDENTIAL_REJECTED' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(vi.mocked(notify).mock.calls[0][0]).toMatchObject({ status: 422 });
  });

  it('3speak connect dialog reports a dead hub session (401) to the session-expiry handler', async () => {
    const notify = vi.mocked(notifyIfSessionExpired);
    notify.mockClear();
    await submitThreespeakConnect(401, { success: false, error: 'Authentication required.' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(vi.mocked(notify).mock.calls[0][0]).toMatchObject({ status: 401 });
  });
});

describe('Pinterest accounts section', () => {
  beforeEach(() => {
    vi.mocked(pinterestOAuth.startOAuth).mockClear();
  });

  it('renders the section with its localized copy and starts OAuth from its button', () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.getByText('accounts.pinterestLabel')).toBeTruthy();
    expect(screen.getByText(/accounts\.pinterestDescription/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'accounts.connectFirst' })[6] as HTMLElement);
    expect(pinterestOAuth.startOAuth).toHaveBeenCalledTimes(1);
  });

  it('lists each connected Pinterest account, marking a stored name or the account id', () => {
    vi.mocked(usePinterestAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          { provider: 'pinterest', recordId: 'r1', providerAccountId: '111', accountName: 'Maker', connectedAt: 0, lastUsed: 0 },
          { provider: 'pinterest', recordId: 'r2', providerAccountId: '222', accountName: null, connectedAt: 0, lastUsed: 0 },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const cards = screen.getAllByTestId('account-card').filter((el) => el.getAttribute('data-provider') === 'pinterest');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveAttribute('data-label-origin', 'stored');
    expect(cards[1]).toHaveAttribute('data-label-origin', 'provider_id');
    expect(screen.getByText('Maker')).toBeTruthy();
    expect(screen.getByText('222')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'accounts.connectAnother' }).length).toBeGreaterThan(0);
  });

  it('disables the connect button while the OAuth popup is opening', () => {
    vi.mocked(usePinterestOAuth).mockReturnValue({ ...pinterestOAuth, isLoading: true });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const button = screen.getAllByRole('button', { name: 'accounts.connectFirst' })[6] as HTMLButtonElement;
    expect(button).toBeDisabled();
  });
});

describe('Fanvue accounts section', () => {
  it('renders the section with its localized copy and starts OAuth from its button', () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.getByText('accounts.fanvueLabel')).toBeTruthy();
    expect(screen.getByText(/accounts\.fanvueDescription/)).toBeInTheDocument();
    fireEvent.click(connectButton('fanvue'));
    expect(fanvueOAuth.startOAuth).toHaveBeenCalledTimes(1);
  });

  it('lists each connected Fanvue account, marking a stored name or the account id', () => {
    vi.mocked(useFanvueAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          { provider: 'fanvue', recordId: 'r1', providerAccountId: 'fv-1', accountName: 'Maker', profilePictureUrl: 'https://media.fanvue.com/a.jpg', connectedAt: 0, lastUsed: 0 },
          { provider: 'fanvue', recordId: 'r2', providerAccountId: 'fv-2', accountName: null, connectedAt: 0, lastUsed: 0 },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const cards = screen.getAllByTestId('account-card').filter((el) => el.getAttribute('data-provider') === 'fanvue');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByText('Maker')).toBeTruthy();
    expect(within(cards[1]).getByText('fv-2')).toBeTruthy();
  });
});

describe('Rumble accounts section', () => {
  async function submitRumbleConnect(status: number, body: unknown) {
    const fetchMock = vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }));
    vi.stubGlobal('fetch', fetchMock);
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(connectButton('rumble'));
    fireEvent.change(await screen.findByTestId('rumble-handle-input'), { target: { value: 'chan-1' } });
    fireEvent.change(screen.getByTestId('rumble-password-input'), { target: { value: 'a'.repeat(40) } });
    fireEvent.click(screen.getByTestId('rumble-connect-button'));
    return fetchMock;
  }

  it('renders the section with its localized copy and opens the credential dialog from its button', async () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.getByText('accounts.rumbleLabel')).toBeTruthy();
    expect(screen.getByText(/accounts\.rumbleDescription/)).toBeInTheDocument();
    fireEvent.click(connectButton('rumble'));
    expect(await screen.findByTestId('rumble-handle-input')).toBeTruthy();
    expect(screen.getByTestId('rumble-password-input')).toBeTruthy();
  });

  it('lists each connected channel, marking a stored name or the channel id', () => {
    vi.mocked(useRumbleAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          { provider: 'rumble', recordId: 'r1', providerAccountId: 'chan-1', accountName: 'My Channel', connectedAt: 0, lastUsed: 0 },
          { provider: 'rumble', recordId: 'r2', providerAccountId: 'chan-2', accountName: null, connectedAt: 0, lastUsed: 0 },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const cards = screen.getAllByTestId('account-card').filter((el) => el.getAttribute('data-provider') === 'rumble');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveAttribute('data-label-origin', 'stored');
    expect(cards[1]).toHaveAttribute('data-label-origin', 'provider_id');
    expect(screen.getByText('My Channel')).toBeTruthy();
    expect(screen.getByText('chan-2')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'accounts.connectAnother' }).length).toBeGreaterThan(0);
  });

  it('renders the dialog copy and starts closed with empty fields', async () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.queryByTestId('rumble-handle-input')).not.toBeInTheDocument();
    fireEvent.click(connectButton('rumble'));
    expect(await screen.findByTestId('rumble-handle-input')).toBeTruthy();
    expect(screen.getByText('accounts.rumbleConnectTitle')).toBeTruthy();
    expect(screen.getByText('accounts.rumbleConnectHint')).toBeTruthy();
    expect(screen.getByText('accounts.rumbleChannelLabel')).toBeTruthy();
    expect(screen.getByText('accounts.rumbleTokenLabel')).toBeTruthy();
    expect(screen.getByText('accounts.rumbleConnect')).toBeTruthy();
    expect(screen.getByText('accounts.rumbleSecurityHint')).toBeTruthy();
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-labelledby', 'rumble-dialog-title');
    expect(document.getElementById('rumble-dialog-title')).toHaveTextContent('accounts.rumbleConnectTitle');
    expect(screen.getByTestId('rumble-handle-input')).toHaveValue('');
    expect(screen.getByTestId('rumble-password-input')).toHaveValue('');
  });

  it('closes the Rumble dialog from its close button', async () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(connectButton('rumble'));
    expect(await screen.findByTestId('rumble-handle-input')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'accounts.closeDialog' }));
    await waitFor(() => expect(screen.queryByTestId('rumble-handle-input')).not.toBeInTheDocument());
  });

  it('keeps the Rumble connect button disabled until both fields are non-blank', async () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(connectButton('rumble'));
    const button = await screen.findByTestId('rumble-connect-button');
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByTestId('rumble-handle-input'), { target: { value: '   ' } });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByTestId('rumble-handle-input'), { target: { value: 'chan-1' } });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByTestId('rumble-password-input'), { target: { value: '   ' } });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByTestId('rumble-password-input'), { target: { value: 'a'.repeat(40) } });
    expect(button).not.toBeDisabled();
  });

  it('renders no Rumble cards when the query has no data', () => {
    vi.mocked(useRumbleAccountsQuery, { partial: true }).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.queryAllByTestId('account-card')).toHaveLength(0);
  });

  it('posts trimmed values, closes the dialog and refetches on success', async () => {
    const refetch = vi.fn();
    vi.mocked(useRumbleAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [] },
      isLoading: false,
      error: null,
      refetch,
    });
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true }) }));
    vi.stubGlobal('fetch', fetchMock);
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(connectButton('rumble'));
    fireEvent.change(await screen.findByTestId('rumble-handle-input'), { target: { value: '  chan-1  ' } });
    fireEvent.change(screen.getByTestId('rumble-password-input'), { target: { value: 'a'.repeat(40) } });
    fireEvent.click(screen.getByTestId('rumble-connect-button'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/rumble-connect');
    expect(init.method).toBe('POST');
    expect((init.body as FormData).get('channelId')).toBe('chan-1');
    await waitFor(() => expect(screen.queryByTestId('rumble-handle-input')).not.toBeInTheDocument());
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('rumble-connect-error')).not.toBeInTheDocument();
  });

  it('disables the connect button while the request is pending and re-enables it after', async () => {
    let resolveFetch = (_value: unknown): void => undefined;
    const fetchMock = vi.fn(
      () => new Promise((resolve) => { resolveFetch = resolve as (value: unknown) => void; }),
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(connectButton('rumble'));
    fireEvent.change(await screen.findByTestId('rumble-handle-input'), { target: { value: 'chan-1' } });
    fireEvent.change(screen.getByTestId('rumble-password-input'), { target: { value: 'a'.repeat(40) } });
    fireEvent.click(screen.getByTestId('rumble-connect-button'));
    await waitFor(() => expect(screen.getByTestId('rumble-connect-button')).toBeDisabled());
    resolveFetch({ ok: true, status: 200, json: async () => ({ success: true }) });
    await waitFor(() => expect(screen.queryByTestId('rumble-handle-input')).not.toBeInTheDocument());
  });

  it('reports a dead hub session (401), shows the error text and clears the token', async () => {
    const notify = vi.mocked(notifyIfSessionExpired);
    notify.mockClear();
    const fetchMock = await submitRumbleConnect(401, { success: false, error: 'Authentication required.' });
    expect(await screen.findByTestId('rumble-connect-error')).toHaveTextContent('accounts.rumbleConnectError');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(vi.mocked(notify).mock.calls[0][0]).toMatchObject({ status: 401 });
    expect(screen.getByTestId('rumble-password-input')).toHaveValue('');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows the error text when the connect request throws', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(connectButton('rumble'));
    fireEvent.change(await screen.findByTestId('rumble-handle-input'), { target: { value: 'chan-1' } });
    fireEvent.change(screen.getByTestId('rumble-password-input'), { target: { value: 'a'.repeat(40) } });
    fireEvent.click(screen.getByTestId('rumble-connect-button'));
    expect(await screen.findByTestId('rumble-connect-error')).toHaveTextContent('accounts.rumbleConnectError');
  });

  it('names the stored channel in the disconnect dialog', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: true });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useRumbleAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'rumble', recordId: 'r1', providerAccountId: 'chan-1', accountName: 'My Channel', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('rumble-disconnect-button'));
    expect(await screen.findByTestId('confirm-dialog')).toHaveTextContent('My Channel');
  });

  it('posts channelId + accessToken to /api/rumble-connect and shows the error on a 400', async () => {
    const fetchMock = await submitRumbleConnect(400, { success: false, error: 'bad token' });
    expect(await screen.findByTestId('rumble-connect-error')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/rumble-connect');
    const form = init.body as FormData;
    expect(form.get('channelId')).toBe('chan-1');
    expect(form.get('accessToken')).toBe('a'.repeat(40));
  });

  it('reports a Rumble disconnect failure for that provider', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: false });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useRumbleAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'rumble', recordId: 'r1', providerAccountId: 'chan-1', accountName: 'My Channel', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('rumble-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(reportAccountDisconnectFailed).toHaveBeenCalledWith('rumble', 'rejected'));
  });
});

describe('Dev.to accounts section', () => {
  it('renders the section, lists a connected account by username and opens the api key dialog', async () => {
    vi.mocked(useDevtoAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          { provider: 'devto', recordId: 'd1', providerAccountId: '42', accountName: 'Alice Example', username: 'alice', name: 'Alice Example', connectedAt: 0, lastUsed: 0 },
          { provider: 'devto', recordId: 'd2', providerAccountId: '43', accountName: null, connectedAt: 0, lastUsed: 0, status: 'error' },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.getByText('accounts.devtoLabel')).toBeTruthy();
    const cards = screen.getAllByTestId('account-card').filter((el) => el.getAttribute('data-provider') === 'devto');
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent('@alice');
    expect(cards[1]).toHaveTextContent('43');
    fireEvent.click(screen.getAllByRole('button', { name: 'accounts.connectAnother' }).at(-1) as HTMLElement);
    expect(await screen.findByTestId('devto-api-key-input')).toBeTruthy();
    expect(screen.getByText('accounts.devtoConnectTitle')).toBeTruthy();
    expect(screen.getByText('accounts.devtoApiKeyLabel')).toBeTruthy();
    expect(screen.getByText('accounts.devtoSecurityHint')).toBeTruthy();
  });
});

describe('error state wiring — broken cards offer reconnect, healthy cards keep trash', () => {
  function sectionByLabel(labelKey: string): HTMLElement {
    const section = screen.getByText(labelKey).closest('section');
    if (!section) throw new Error(`missing section ${labelKey}`);
    return section;
  }

  function expectBrokenSection(section: HTMLElement, type: string): void {
    expect(within(section).getByTestId(`${type}-reconnect-button`)).toBeTruthy();
    expect(within(section).getByTestId(`${type}-disconnect-button`)).toBeTruthy();
    expect(within(section).getByText('accounts.accountWithIssue')).toBeTruthy();
  }

  function expectHealthySection(section: HTMLElement, type: string): void {
    expect(within(section).queryByTestId(`${type}-reconnect-button`)).toBeNull();
    expect(within(section).queryByText('accounts.accountWithIssue')).toBeNull();
    expect(within(section).queryByText('accounts.accountsWithIssues')).toBeNull();
  }

  interface OAuthSection {
    type: string;
    label: string;
    brokenName: string;
    healthyName: string;
    setAccounts: (which: AccountPick) => void;
    armOAuth: () => () => Promise<void>;
  }

  const youtubeStart = { fn: vi.fn() };
  const instagramStart = { fn: vi.fn() };
  const linkedinStart = { fn: vi.fn() };

  const oauthSections: OAuthSection[] = [
    {
      type: 'youtube',
      label: 'accounts.youtubeLabel',
      brokenName: 'Broken Channel',
      healthyName: 'OK Channel',
      setAccounts: (which) => {
        const broken = { provider: 'youtube', recordId: 'r-broken', channelId: 'ch-broken', channelName: 'Broken Channel', status: 'error', connectedAt: 0, lastUsed: 0 } as const;
        const healthy = { provider: 'youtube', recordId: 'r-ok', channelId: 'ch-ok', channelName: 'OK Channel', status: 'ok', connectedAt: 0, lastUsed: 0 } as const;
        const accounts = pickAccounts(which, broken, healthy);
        vi.mocked(useYouTubeAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts }, isLoading: false });
      },
      armOAuth: () => {
        youtubeStart.fn = vi.fn().mockResolvedValue(undefined);
        vi.mocked(useYouTubeOAuth).mockReturnValue({ startOAuth: youtubeStart.fn, isLoading: false, error: null });
        return youtubeStart.fn;
      },
    },
    {
      type: 'instagram',
      label: 'accounts.instagramLabel',
      brokenName: '@brokenuser',
      healthyName: '@okuser',
      setAccounts: (which) => {
        const broken = { provider: 'instagram', recordId: 'r-broken', igUserId: 'ig-broken', username: 'brokenuser', status: 'error', connectedAt: 0, lastUsed: 0 } as const;
        const healthy = { provider: 'instagram', recordId: 'r-ok', igUserId: 'ig-ok', username: 'okuser', status: 'ok', connectedAt: 0, lastUsed: 0 } as const;
        const accounts = pickAccounts(which, broken, healthy);
        vi.mocked(useInstagramAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts }, isLoading: false });
      },
      armOAuth: () => {
        instagramStart.fn = vi.fn().mockResolvedValue(undefined);
        vi.mocked(useInstagramOAuth).mockReturnValue({ startOAuth: instagramStart.fn, isLoading: false, error: null });
        return instagramStart.fn;
      },
    },
    {
      type: 'linkedin',
      label: 'accounts.linkedinLabel',
      brokenName: 'Broken Org',
      healthyName: 'OK Member',
      setAccounts: (which) => {
        const broken = { provider: 'linkedin', recordId: 'r-broken', providerAccountId: 'urn:li:organization:999', accountName: 'Broken Org', accountMetadata: { kind: 'organization', name: 'Broken Org' }, status: 'error', connectedAt: 0, lastUsed: 0 } as const;
        const healthy = { provider: 'linkedin', recordId: 'r-ok', providerAccountId: 'member-ok', accountName: 'OK Member', accountMetadata: { kind: 'member', name: 'OK Member' }, status: 'ok', connectedAt: 0, lastUsed: 0 } as const;
        const accounts = pickAccounts(which, broken, healthy);
        vi.mocked(useLinkedinAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts }, isLoading: false });
      },
      armOAuth: () => {
        linkedinStart.fn = vi.fn().mockResolvedValue(undefined);
        vi.mocked(useLinkedInOAuth).mockReturnValue({ startOAuth: linkedinStart.fn, isLoading: false, error: null });
        return linkedinStart.fn;
      },
    },
    {
      type: 'threads',
      label: 'accounts.threadsLabel',
      brokenName: 'broken',
      healthyName: 'ok',
      setAccounts: (which) => {
        const broken = { provider: 'threads', recordId: 'r-broken', providerAccountId: '42', accountName: 'broken', status: 'error', connectedAt: 0, lastUsed: 0 } as const;
        const healthy = { provider: 'threads', recordId: 'r-ok', providerAccountId: '43', accountName: 'ok', status: 'ok', connectedAt: 0, lastUsed: 0 } as const;
        const accounts = pickAccounts(which, broken, healthy);
        vi.mocked(useThreadsAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts }, isLoading: false, error: null, refetch: vi.fn() });
      },
      armOAuth: () => threadsOAuth.startOAuth,
    },
    {
      type: 'facebook',
      label: 'accounts.facebookLabel',
      brokenName: 'Broken Page',
      healthyName: 'OK Page',
      setAccounts: (which) => {
        const broken = { provider: 'facebook', recordId: 'r-broken', providerAccountId: '111', accountName: 'Broken Page', status: 'error', connectedAt: 0, lastUsed: 0 } as const;
        const healthy = { provider: 'facebook', recordId: 'r-ok', providerAccountId: '222', accountName: 'OK Page', status: 'ok', connectedAt: 0, lastUsed: 0 } as const;
        const accounts = pickAccounts(which, broken, healthy);
        vi.mocked(useFacebookAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts }, isLoading: false, error: null, refetch: vi.fn() });
      },
      armOAuth: () => facebookOAuth.startOAuth,
    },
    {
      type: 'pinterest',
      label: 'accounts.pinterestLabel',
      brokenName: 'Broken Pin',
      healthyName: 'OK Pin',
      setAccounts: (which) => {
        const broken = { provider: 'pinterest', recordId: 'r-broken', providerAccountId: 'p1', accountName: 'Broken Pin', status: 'error', connectedAt: 0, lastUsed: 0 } as const;
        const healthy = { provider: 'pinterest', recordId: 'r-ok', providerAccountId: 'p2', accountName: 'OK Pin', status: 'ok', connectedAt: 0, lastUsed: 0 } as const;
        const accounts = pickAccounts(which, broken, healthy);
        vi.mocked(usePinterestAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts }, isLoading: false, error: null, refetch: vi.fn() });
      },
      armOAuth: () => pinterestOAuth.startOAuth,
    },
    {
      type: 'fanvue',
      label: 'accounts.fanvueLabel',
      brokenName: 'Broken Fan',
      healthyName: 'OK Fan',
      setAccounts: (which) => {
        const broken = { provider: 'fanvue', recordId: 'r-broken', providerAccountId: 'f1', accountName: 'Broken Fan', status: 'error', connectedAt: 0, lastUsed: 0 } as const;
        const healthy = { provider: 'fanvue', recordId: 'r-ok', providerAccountId: 'f2', accountName: 'OK Fan', status: 'ok', connectedAt: 0, lastUsed: 0 } as const;
        const accounts = pickAccounts(which, broken, healthy);
        vi.mocked(useFanvueAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts }, isLoading: false, error: null, refetch: vi.fn() });
      },
      armOAuth: () => fanvueOAuth.startOAuth,
    },
  ];

  for (const section of oauthSections) {
    it(`${section.type}: broken card offers reconnect, healthy card keeps trash, pill shows`, () => {
      section.setAccounts('both');
      render(<AccountsSection />, { wrapper: createWrapper() });
      const el = sectionByLabel(section.label);
      expectBrokenSection(el, section.type);
      expect(within(el).getByText(section.brokenName)).toBeTruthy();
      expect(within(el).getByText(section.healthyName)).toBeTruthy();
    });

    it(`${section.type}: healthy-only section shows no pill and no reconnect`, () => {
      section.setAccounts('healthy');
      render(<AccountsSection />, { wrapper: createWrapper() });
      const el = sectionByLabel(section.label);
      expectHealthySection(el, section.type);
      expect(within(el).getAllByTestId(`${section.type}-disconnect-button`)).toHaveLength(1);
    });

    it(`${section.type}: reconnect starts OAuth`, () => {
      const startOAuth = section.armOAuth();
      section.setAccounts('broken');
      render(<AccountsSection />, { wrapper: createWrapper() });
      const el = sectionByLabel(section.label);
      fireEvent.click(within(el).getByTestId(`${section.type}-reconnect-button`));
      expect(startOAuth).toHaveBeenCalledTimes(1);
    });
  }

  it('youtube: selecting an account toggles it with the youtube provider id', () => {
    oauthSections[0].setAccounts('both');
    render(<AccountsSection />, { wrapper: createWrapper() });
    const el = sectionByLabel('accounts.youtubeLabel');
    fireEvent.click(within(el).getAllByTestId('account-card-select')[0]);
    expect(mockStoreState.toggleSelectedAccount).toHaveBeenCalledWith('youtube', 'ch-broken');
  });

  interface CredentialSection {
    type: string;
    label: string;
    inputTestId: string;
    prefilled: string;
    setAccounts: (which: AccountPick) => void;
  }

  const credentialSections: CredentialSection[] = [
    {
      type: 'bluesky',
      label: 'accounts.blueskyLabel',
      inputTestId: 'bluesky-handle-input',
      prefilled: 'broken.bsky.social',
      setAccounts: (which) => {
        const broken = { provider: 'bluesky', recordId: 'r-broken', did: 'did:plc:broken', handle: 'broken.bsky.social', displayName: 'Broken', status: 'error', connectedAt: 0, lastUsed: 0 } as const;
        const healthy = { provider: 'bluesky', recordId: 'r-ok', did: 'did:plc:ok', handle: 'ok.bsky.social', status: 'ok', connectedAt: 0, lastUsed: 0 } as const;
        const accounts = pickAccounts(which, broken, healthy);
        vi.mocked(useBlueskyAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts }, isLoading: false });
      },
    },
    {
      type: 'rumble',
      label: 'accounts.rumbleLabel',
      inputTestId: 'rumble-handle-input',
      prefilled: 'chan-broken',
      setAccounts: (which) => {
        const broken = { provider: 'rumble', recordId: 'r-broken', providerAccountId: 'chan-broken', accountName: 'chan-broken', status: 'error', connectedAt: 0, lastUsed: 0 } as const;
        const healthy = { provider: 'rumble', recordId: 'r-ok', providerAccountId: 'chan-ok', accountName: 'chan-ok', status: 'ok', connectedAt: 0, lastUsed: 0 } as const;
        const accounts = pickAccounts(which, broken, healthy);
        vi.mocked(useRumbleAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts }, isLoading: false, error: null, refetch: vi.fn() });
      },
    },
    {
      type: '3speak',
      label: 'accounts.threespeakLabel',
      inputTestId: 'threespeak-handle-input',
      prefilled: 'broken-hive',
      setAccounts: (which) => {
        const broken = { provider: '3speak', recordId: 'r-broken', providerAccountId: 'broken-hive', accountName: 'Broken Hive', status: 'error', connectedAt: 0, lastUsed: 0 } as const;
        const healthy = { provider: '3speak', recordId: 'r-ok', providerAccountId: 'ok-hive', accountName: 'OK Hive', status: 'ok', connectedAt: 0, lastUsed: 0 } as const;
        const accounts = pickAccounts(which, broken, healthy);
        vi.mocked(useThreespeakAccountsQuery, { partial: true }).mockReturnValue({ data: { authenticated: true, accounts }, isLoading: false, error: null, refetch: vi.fn() });
      },
    },
  ];

  for (const section of credentialSections) {
    it(`${section.type}: broken card offers reconnect, healthy card keeps trash, pill shows`, () => {
      section.setAccounts('both');
      render(<AccountsSection />, { wrapper: createWrapper() });
      const el = sectionByLabel(section.label);
      expectBrokenSection(el, section.type);
    });

    it(`${section.type}: healthy-only section shows no pill and no reconnect`, () => {
      section.setAccounts('healthy');
      render(<AccountsSection />, { wrapper: createWrapper() });
      const el = sectionByLabel(section.label);
      expectHealthySection(el, section.type);
      expect(within(el).getAllByTestId(`${section.type}-disconnect-button`)).toHaveLength(1);
    });

    it(`${section.type}: reconnect reopens the dialog with the handle prefilled`, async () => {
      section.setAccounts('broken');
      render(<AccountsSection />, { wrapper: createWrapper() });
      const el = sectionByLabel(section.label);
      fireEvent.click(within(el).getByTestId(`${section.type}-reconnect-button`));
      const input = await screen.findByTestId(section.inputTestId);
      expect(input).toHaveValue(section.prefilled);
    });
  }


  it('two broken accounts show the plural issue pill', () => {
    vi.mocked(useYouTubeAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          { provider: 'youtube', recordId: 'r-1', channelId: 'ch-1', channelName: 'Ch 1', status: 'error', connectedAt: 0, lastUsed: 0 },
          { provider: 'youtube', recordId: 'r-2', channelId: 'ch-2', channelName: 'Ch 2', status: 'error', connectedAt: 0, lastUsed: 0 },
        ],
      },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const el = sectionByLabel('accounts.youtubeLabel');
    expect(within(el).getByText('accounts.accountsWithIssues')).toBeTruthy();
    expect(within(el).queryByText('accounts.accountWithIssue')).toBeNull();
    expect(within(el).getAllByTestId('youtube-reconnect-button')).toHaveLength(2);
  });
});

describe('disconnect dialog names the account', () => {
  async function openDisconnect(buttonTestId: string): Promise<HTMLElement> {
    fireEvent.click(screen.getByTestId(buttonTestId));
    return screen.findByTestId('confirm-dialog');
  }

  function dialogAccount(dialog: HTMLElement): string {
    return within(dialog).getByTestId('confirm-dialog-detail').textContent ?? '';
  }

  it('instagram: names the handle with @', async () => {
    vi.mocked(useInstagramAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'instagram', recordId: 'r1', igUserId: 'ig1', username: 'instauser', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const dialog = await openDisconnect('instagram-disconnect-button');
    expect(dialogAccount(dialog)).toBe('@instauser');
  });

  it('linkedin: names the member by name and the org by its id', async () => {
    vi.mocked(useLinkedinAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          { provider: 'linkedin', recordId: 'r1', providerAccountId: 'member-123', accountName: 'Ryan Carlos', accountMetadata: { kind: 'member', name: 'Ryan Carlos' }, connectedAt: 0, lastUsed: 0 },
          { provider: 'linkedin', recordId: 'r2', providerAccountId: 'urn:li:organization:111', accountName: '', accountMetadata: { kind: 'organization', name: 'Company Inc' }, connectedAt: 0, lastUsed: 0 },
        ],
      },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const buttons = screen.getAllByTestId('linkedin-disconnect-button');
    fireEvent.click(buttons[0]);
    expect(dialogAccount(await screen.findByTestId('confirm-dialog'))).toBe('Ryan Carlos');
    fireEvent.click(screen.getByTestId('confirm-dialog-cancel'));
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument());
    fireEvent.click(buttons[1]);
    expect(dialogAccount(await screen.findByTestId('confirm-dialog'))).toBe('urn:li:organization:111');
  });

  it('threads: names the account by its handle', async () => {
    vi.mocked(useThreadsAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'threads', recordId: 'r1', providerAccountId: '42', accountName: 'ana', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const dialog = await openDisconnect('threads-disconnect-button');
    expect(dialogAccount(dialog)).toBe('ana');
  });

  it('facebook: names the Page by its stored name', async () => {
    vi.mocked(useFacebookAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'facebook', recordId: 'r1', providerAccountId: '111', accountName: 'My Page', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const dialog = await openDisconnect('facebook-disconnect-button');
    expect(dialogAccount(dialog)).toBe('My Page');
  });

  it('pinterest: disconnects the account after confirmation', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: true });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(usePinterestAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'pinterest', recordId: 'r1', providerAccountId: 'p1', accountName: 'My Pin', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const dialog = await openDisconnect('pinterest-disconnect-button');
    expect(dialogAccount(dialog)).toBe('My Pin');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ providerAccountId: 'p1' }));
    expect(useDisconnectAccountMutation).toHaveBeenCalledWith('pinterest');
  });

  it('fanvue: disconnects the account after confirmation', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: true });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useFanvueAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'fanvue', recordId: 'r1', providerAccountId: 'f1', accountName: 'My Fan', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const dialog = await openDisconnect('fanvue-disconnect-button');
    expect(dialogAccount(dialog)).toBe('My Fan');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ providerAccountId: 'f1' }));
    expect(useDisconnectAccountMutation).toHaveBeenCalledWith('fanvue');
  });

  it('bluesky: names the account by its display name', async () => {
    vi.mocked(useBlueskyAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: 'bluesky', recordId: 'r1', did: 'did:plc:a', handle: 'a.bsky.social', displayName: 'Habit Loom', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const dialog = await openDisconnect('bluesky-disconnect-button');
    expect(dialogAccount(dialog)).toBe('Habit Loom');
  });

  it('3speak: names the account by its stored name', async () => {
    vi.mocked(useThreespeakAccountsQuery, { partial: true }).mockReturnValue({
      data: { authenticated: true, accounts: [{ provider: '3speak', recordId: 'r1', providerAccountId: 'alice', accountName: 'Alice in Hive', connectedAt: 0, lastUsed: 0 }] },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const dialog = await openDisconnect('3speak-disconnect-button');
    expect(dialogAccount(dialog)).toBe('Alice in Hive');
  });
});

function connectButton(provider: string): HTMLElement {
  const section = screen.getByRole('img', { name: provider }).closest('section');
  if (section === null) throw new Error(`missing section for ${provider}`);
  return within(section).getByRole('button', { name: 'accounts.connectFirst' });
}

describe('app/(main)/accounts/page — unconfigured OAuth networks', () => {
  function flags(off: ReadonlySet<OAuthConnectProvider>): Record<OAuthConnectProvider, boolean> {
    return Object.fromEntries(OAUTH_CONNECT_PROVIDERS.map((provider) => [provider, !off.has(provider)])) as Record<OAuthConnectProvider, boolean>;
  }

  it('leaves every connect button enabled when no configuration map is provided', () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.queryByTestId('provider-not-configured')).not.toBeInTheDocument();
    expect(connectButton('youtube')).toBeEnabled();
    expect(connectButton('bluesky')).toBeEnabled();
    expect(screen.getByTestId('meta-restricted-notice')).toBeInTheDocument();
  });

  it('disables an OAuth network that is not configured and keeps key-based networks enabled', () => {
    const startOAuth = vi.fn();
    vi.mocked(useYouTubeOAuth).mockReturnValue({ startOAuth, isLoading: false, error: null });
    render(
      <OAuthConfiguredProvider configured={flags(new Set(['youtube']))}>
        <AccountsSection />
      </OAuthConfiguredProvider>,
      { wrapper: createWrapper() },
    );
    const youtube = connectButton('youtube');
    expect(youtube).toBeDisabled();
    expect(within(youtube.closest('section') as HTMLElement).getByTestId('provider-not-configured')).toHaveTextContent('accounts.notConfigured');
    expect(within(youtube.closest('section') as HTMLElement).queryByTestId('icon-spinner')).not.toBeInTheDocument();
    fireEvent.click(youtube);
    expect(startOAuth).not.toHaveBeenCalled();
    expect(connectButton('instagram')).toBeEnabled();
    for (const provider of DIRECT_CONNECT_PROVIDERS) {
      expect(connectButton(provider)).toBeEnabled();
      expect(within(connectButton(provider).closest('section') as HTMLElement).queryByTestId('provider-not-configured')).not.toBeInTheDocument();
    }
    expect(screen.getByTestId('meta-restricted-notice')).toBeInTheDocument();
  });
});

describe('app/(main)/accounts/page — Mastodon connect', () => {
  const mastodonConnectButton = (): HTMLElement =>
    connectButton('mastodon');

  it('opens the instance dialog with its copy and keeps submit disabled until a host is typed', async () => {
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(mastodonConnectButton());
    expect(await screen.findByTestId('mastodon-instance-input')).toBeInTheDocument();
    expect(screen.getByText('accounts.mastodonConnectTitle')).toBeTruthy();
    expect(screen.getByText('accounts.mastodonConnectHint')).toBeTruthy();
    expect(screen.getByText('accounts.mastodonInstanceLabel')).toBeTruthy();
    expect(screen.getByText('accounts.mastodonConnect')).toBeTruthy();
    expect(screen.getByText('accounts.mastodonSecurityHint')).toBeTruthy();
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-labelledby', 'mastodon-dialog-title');
    expect(document.getElementById('mastodon-dialog-title')).toHaveTextContent('accounts.mastodonConnectTitle');
    const submit = screen.getByTestId('mastodon-connect-button');
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByTestId('mastodon-instance-input'), { target: { value: '   ' } });
    expect(submit).toBeDisabled();
  });

  it('submits the trimmed instance, closes the dialog and clears the field on success', async () => {
    const startOAuth = vi.fn().mockResolvedValue(true);
    vi.mocked(useMastodonOAuth).mockReturnValue({ startOAuth, isLoading: false, error: null });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(mastodonConnectButton());
    fireEvent.change(await screen.findByTestId('mastodon-instance-input'), { target: { value: '  mastodon.social  ' } });
    fireEvent.click(screen.getByTestId('mastodon-connect-button'));
    await waitFor(() => expect(startOAuth).toHaveBeenCalledWith('mastodon.social'));
    await waitFor(() => expect(screen.queryByTestId('mastodon-instance-input')).not.toBeInTheDocument());
    fireEvent.click(mastodonConnectButton());
    expect(await screen.findByTestId('mastodon-instance-input')).toHaveValue('');
  });

  it('keeps the dialog open and shows the localized error when OAuth start fails', async () => {
    const startOAuth = vi.fn().mockResolvedValue(false);
    vi.mocked(useMastodonOAuth).mockReturnValue({
      startOAuth,
      isLoading: false,
      error: 'accounts.mastodonHostBlocked',
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(mastodonConnectButton());
    fireEvent.change(await screen.findByTestId('mastodon-instance-input'), { target: { value: 'localhost' } });
    fireEvent.click(screen.getByTestId('mastodon-connect-button'));
    await waitFor(() => expect(startOAuth).toHaveBeenCalledWith('localhost'));
    expect(await screen.findByTestId('mastodon-connect-error')).toHaveTextContent('accounts.mastodonHostBlocked');
    expect(screen.getByTestId('mastodon-instance-input')).toBeInTheDocument();
  });

  it('renders a connect error outside the closed dialog and hides the duplicate inside it', async () => {
    vi.mocked(useMastodonOAuth).mockReturnValue({
      startOAuth: vi.fn().mockResolvedValue(true),
      isLoading: false,
      error: 'accounts.mastodonUnreachable',
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    expect(screen.queryByTestId('mastodon-connect-error')).not.toBeInTheDocument();
    expect(screen.getByText('accounts.mastodonUnreachable')).toBeInTheDocument();
    fireEvent.click(mastodonConnectButton());
    expect(await screen.findByTestId('mastodon-connect-error')).toHaveTextContent('accounts.mastodonUnreachable');
    expect(screen.getAllByText('accounts.mastodonUnreachable')).toHaveLength(1);
  });

  it('shows the @acct@instance handle and reconnects with the stored instance prefilled', async () => {
    const startOAuth = vi.fn().mockResolvedValue(true);
    vi.mocked(useMastodonOAuth).mockReturnValue({ startOAuth, isLoading: false, error: null });
    vi.mocked(useMastodonAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          {
            provider: 'mastodon',
            recordId: 'r1',
            providerAccountId: 'mastodon.social:1',
            accountName: '@ana@mastodon.social',
            instance: 'mastodon.social',
            acct: 'ana@mastodon.social',
            displayName: '',
            status: 'error',
            connectedAt: 0,
            lastUsed: 0,
          },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const card = screen.getAllByTestId('account-card').find((el) => el.getAttribute('data-provider') === 'mastodon');
    expect(card).toBeTruthy();
    expect(within(card as HTMLElement).getByText('@ana@mastodon.social')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('mastodon-reconnect-button'));
    expect(await screen.findByTestId('mastodon-instance-input')).toHaveValue('mastodon.social');
  });

  it('shows the display name over the handle when the account has one', () => {
    vi.mocked(useMastodonAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          {
            provider: 'mastodon',
            recordId: 'r1',
            providerAccountId: 'mastodon.social:1',
            accountName: '@ana@mastodon.social',
            instance: 'mastodon.social',
            acct: 'ana@mastodon.social',
            displayName: 'Ana',
            profilePictureUrl: 'https://mastodon.social/avatar.png',
            status: 'ok',
            connectedAt: 0,
            lastUsed: 0,
          },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    const card = screen.getAllByTestId('account-card').find((el) => el.getAttribute('data-provider') === 'mastodon');
    expect(within(card as HTMLElement).getByText('Ana')).toBeInTheDocument();
    expect(card).toHaveAttribute('data-stored-display-name', 'Ana');
  });

  it('disconnects a Mastodon account using host:accountId', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: true });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    vi.mocked(useMastodonAccountsQuery, { partial: true }).mockReturnValue({
      data: {
        authenticated: true,
        accounts: [
          {
            provider: 'mastodon',
            recordId: 'r1',
            providerAccountId: 'mastodon.social:1',
            accountName: '@ana@mastodon.social',
            instance: 'mastodon.social',
            acct: 'ana@mastodon.social',
            displayName: '',
            status: 'ok',
            connectedAt: 0,
            lastUsed: 0,
          },
        ],
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    });
    render(<AccountsSection />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('mastodon-disconnect-button'));
    await screen.findByTestId('confirm-dialog');
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ providerAccountId: 'mastodon.social:1' }));
    expect(useDisconnectAccountMutation).toHaveBeenCalledWith('mastodon');
  });
});
