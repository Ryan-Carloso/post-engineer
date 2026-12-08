import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const { pushMock, signOutMock, resetMock } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  signOutMock: vi.fn(),
  resetMock: vi.fn(),
}));

vi.mock('posthog-js', () => ({
  default: {
    reset: (...args: unknown[]) => resetMock(...args),
  },
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: React.ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ComponentProps<'img'>) => <img alt={alt} {...props} />,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock }),
  usePathname: () => '/account',
}));

vi.mock('@/lib/api', () => ({
  useSessionQuery: vi.fn(),
}));

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({
    auth: { signOut: signOutMock },
  }),
}));

vi.mock('@/lib/ui', () => ({
  ProfileIcon: () => <span data-testid="icon-profile" />,
  KeyIcon: () => <span data-testid="icon-key" />,
  CoinsIcon: () => <span data-testid="icon-coins" />,
}));

vi.mock('@/lib/i18n/provider', async () => {
  const react = await vi.importActual<typeof import('react')>('react');
  const t = (key: string) => key;
  const useI18n = () => {
    const [locale, setLocale] = react.useState<'pt' | 'en'>('pt');
    return { locale, setLocale, t };
  };
  function I18nProvider({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
  }
  I18nProvider.displayName = 'I18nProvider';
  return { useI18n, I18nProvider };
});

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

import { AccountPanel, MobileProfileLink } from '../account-panel';
import { useSessionQuery } from '@/lib/api';

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  Wrapper.displayName = 'AccountPanelWrapper';
  return Wrapper;
}

const SESSION_USER = {
  id: 'user-1',
  email: 'user@example.com',
  user_metadata: {
    avatar_url: 'https://example.com/avatar.png',
    name: 'Test User',
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  signOutMock.mockResolvedValue({ error: null });
  mockFetch.mockResolvedValue({
    ok: true,
    json: async () => ({}),
  });
  vi.mocked(useSessionQuery).mockReturnValue({
    data: SESSION_USER,
    isLoading: false,
  } as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('AccountPanel', () => {
  it("renders the user's name and avatar image", () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    expect(screen.getByText('Test User')).toBeInTheDocument();
    const avatar = screen.getByAltText('Test User');
    expect(avatar).toHaveAttribute('src', 'https://example.com/avatar.png');
  });

  it('falls back to the initial-letter circle when there is no avatar_url', () => {
    vi.mocked(useSessionQuery).mockReturnValue({
      data: {
        ...SESSION_USER,
        user_metadata: { name: 'Test User' },
      },
      isLoading: false,
    } as never);
    render(<AccountPanel />, { wrapper: createWrapper() });
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('T')).toBeInTheDocument();
  });

  it('renders the user block as a link to /account', () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    const link = screen.getByTestId('profile-user-link');
    expect(link).toHaveAttribute('href', '/account');
    expect(link).toHaveTextContent('Test User');
  });

  it('marks the signed-in user name and avatar for the ui-diff mask in the sidebar and the mobile header', () => {
    const { unmount } = render(<AccountPanel />, { wrapper: createWrapper() });
    expect(screen.getByTestId('profile-user-link')).toHaveAttribute('data-ui-diff-mask');
    unmount();
    render(<MobileProfileLink />, { wrapper: createWrapper() });
    expect(screen.getByTestId('mobile-profile-link')).toHaveAttribute('data-ui-diff-mask');
  });

  it('renders the version badge when showVersionBadge is set', async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url === '/api/version'
        ? { ok: true, json: async () => ({ version: '1.8.0', build: 502, commit: 'abc123' }) }
        : { ok: false, status: 404, json: async () => ({}) },
    );
    render(<AccountPanel showVersionBadge />, { wrapper: createWrapper() });
    await waitFor(() => {
      expect(screen.getByTestId('version-badge')).toHaveTextContent('BETA - 1.8.0 (502)');
    });
  });

  it('does not render the version badge by default', () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    expect(screen.queryByTestId('version-badge')).not.toBeInTheDocument();
  });

  it('renders the PT/EN locale switcher', () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    expect(screen.getByRole('button', { name: 'PT' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'EN' })).toBeInTheDocument();
  });

  it('keeps the locale buttons at their own height instead of the global 2.75rem button minimum', () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    for (const name of ['PT', 'EN']) {
      expect(screen.getByRole('button', { name }).className.split(' ')).toContain('min-h-0');
    }
  });

  it('renders the API key row linking to the prompts hub, named like the nav tab', () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    const link = screen.getByTestId('profile-api-keys-link');
    expect(link).toHaveAttribute('href', '/recipes');
    expect(link).toHaveTextContent('nav.prompts');
    expect(within(link).getByTestId('icon-key')).toBeInTheDocument();
  });

  it('renders no token balance and no billing row', () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    expect(screen.queryByTestId('token-balance')).not.toBeInTheDocument();
    expect(screen.queryByTestId('profile-billing-link')).not.toBeInTheDocument();
  });

  it('signs out and routes to /login when the sign-out button is clicked', async () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTitle('nav.signOut'));
    await waitFor(() => {
      expect(signOutMock).toHaveBeenCalled();
    });
    expect(signOutMock).toHaveBeenCalledWith({ scope: 'local' });
    expect(resetMock).toHaveBeenCalledTimes(1);
    expect(signOutMock.mock.invocationCallOrder[0]).toBeLessThan(resetMock.mock.invocationCallOrder[0] ?? 0);
    expect(pushMock).toHaveBeenCalledWith('/login');
  });

  it('does not reset PostHog on sign-out in development without the opt-in', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_SEND_IN_DEVELOPMENT', undefined);
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTitle('nav.signOut'));
    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/login');
    });
    expect(resetMock).not.toHaveBeenCalled();
  });

  it('does not reset PostHog when local sign-out fails', async () => {
    signOutMock.mockResolvedValueOnce({ error: { message: 'network down' } });
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTitle('nav.signOut'));
    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/login');
    });
    expect(resetMock).not.toHaveBeenCalled();
  });

  it('still signs out when PostHog reset throws', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    resetMock.mockImplementationOnce(() => {
      throw new TypeError('reset failed');
    });
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTitle('nav.signOut'));
    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/login');
    });
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('[posthog] failed to reset the browser identity'),
    );
    warnSpy.mockRestore();
  });

  it('signs out of all devices only after the confirmation dialog', async () => {
    render(<AccountPanel />, { wrapper: createWrapper() });

    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    expect(screen.getByTestId('sign-out-all-dialog')).toBeInTheDocument();
    expect(signOutMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('sign-out-all-cancel'));
    expect(screen.queryByTestId('sign-out-all-dialog')).not.toBeInTheDocument();
    expect(signOutMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    fireEvent.click(screen.getByTestId('sign-out-all-confirm'));
    await waitFor(() => {
      expect(signOutMock).toHaveBeenCalledWith({ scope: 'global' });
    });
    expect(resetMock).toHaveBeenCalledTimes(1);
    expect(signOutMock.mock.invocationCallOrder[0]).toBeLessThan(resetMock.mock.invocationCallOrder[0] ?? 0);
    expect(pushMock).toHaveBeenCalledWith('/login');
  });

  it('keeps the global sign-out dialog open and its controls disabled while the sign-out is in flight', async () => {
    signOutMock.mockImplementationOnce(() => new Promise(() => {}));
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    fireEvent.click(screen.getByTestId('sign-out-all-confirm'));

    await waitFor(() => {
      expect(signOutMock).toHaveBeenCalledWith({ scope: 'global' });
    });
    expect(screen.getByTestId('sign-out-all-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('sign-out-all-confirm')).toBeDisabled();
    expect(screen.getByTestId('sign-out-all-cancel')).toBeDisabled();
    expect(pushMock).not.toHaveBeenCalled();
    expect(resetMock).not.toHaveBeenCalled();
  });

  it('keeps the dialog open with a retryable error when the global sign-out fails', async () => {
    signOutMock.mockResolvedValueOnce({ error: { message: 'network down' } });
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    fireEvent.click(screen.getByTestId('sign-out-all-confirm'));

    await waitFor(() => {
      expect(screen.getByTestId('sign-out-all-error')).toBeInTheDocument();
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByTestId('sign-out-all-dialog')).toBeInTheDocument();
    expect(pushMock).not.toHaveBeenCalled();
    expect(resetMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('sign-out-all-confirm')).toBeEnabled();
    expect(screen.getByTestId('sign-out-all-cancel')).toBeEnabled();
  });

  it('succeeds on retry after a failed global sign-out', async () => {
    signOutMock
      .mockResolvedValueOnce({ error: { message: 'network down' } })
      .mockResolvedValueOnce({ error: null });
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    fireEvent.click(screen.getByTestId('sign-out-all-confirm'));
    await waitFor(() => {
      expect(screen.getByTestId('sign-out-all-error')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('sign-out-all-confirm'));
    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith('/login');
    });
    expect(screen.queryByTestId('sign-out-all-dialog')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sign-out-all-error')).not.toBeInTheDocument();
    expect(resetMock).toHaveBeenCalledTimes(1);
  });

  it('keeps focus trapped in the dialog on Tab while the sign-out is pending', async () => {
    signOutMock.mockImplementationOnce(() => new Promise(() => {}));
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    fireEvent.click(screen.getByTestId('sign-out-all-confirm'));
    await waitFor(() => {
      expect(signOutMock).toHaveBeenCalledWith({ scope: 'global' });
    });

    const tab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
  });

  it('Escape closes the dialog when the sign-out is not pending', () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    expect(screen.getByTestId('sign-out-all-dialog')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('sign-out-all-dialog')).not.toBeInTheDocument();
    expect(signOutMock).not.toHaveBeenCalled();
  });

  it('Escape does NOT close the dialog while the sign-out is pending', async () => {
    signOutMock.mockImplementationOnce(() => new Promise(() => {}));
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    fireEvent.click(screen.getByTestId('sign-out-all-confirm'));
    await waitFor(() => {
      expect(signOutMock).toHaveBeenCalledWith({ scope: 'global' });
    });

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('sign-out-all-dialog')).toBeInTheDocument();
  });

  it('Tab pulls focus back inside the dialog when focus is on document.body', () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).not.toBe(screen.getByTestId('sign-out-all-cancel'));

    const tab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(screen.getByTestId('sign-out-all-cancel'));

    fireEvent.click(screen.getByTestId('sign-out-all-cancel'));
    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    (document.activeElement as HTMLElement).blur();
    const shiftTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(screen.getByTestId('sign-out-all-confirm'));
  });

  it('renders no user block or sign-out button when there is no session user', () => {
    vi.mocked(useSessionQuery).mockReturnValue({
      data: null,
      isLoading: false,
    } as never);
    render(<AccountPanel />, { wrapper: createWrapper() });
    expect(screen.queryByTestId('profile-user-link')).not.toBeInTheDocument();
    expect(screen.queryByTitle('nav.signOut')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'PT' })).toBeInTheDocument();
  });

  it('hydrates without a mismatch when the session resolves after the server render', async () => {
    vi.mocked(useSessionQuery).mockReturnValue({
      data: null,
      isLoading: true,
    } as never);
    const ServerWrapper = createWrapper();
    const container = document.createElement('div');
    container.innerHTML = renderToString(
      <ServerWrapper>
        <AccountPanel />
      </ServerWrapper>,
    );
    document.body.appendChild(container);
    vi.mocked(useSessionQuery).mockReturnValue({
      data: SESSION_USER,
      isLoading: false,
    } as never);
    const ClientWrapper = createWrapper();
    const recoverableErrors: unknown[] = [];
    let root: { unmount: () => void } | undefined;
    try {
      root = await act(async () =>
        hydrateRoot(
          container,
          <ClientWrapper>
            <AccountPanel />
          </ClientWrapper>,
          { onRecoverableError: (error) => recoverableErrors.push(error) },
        ),
      );
      expect(recoverableErrors).toEqual([]);
      expect(container.querySelector('[data-testid="profile-user-link"]')).not.toBeNull();
    } finally {
      const mounted = root;
      if (mounted !== undefined) act(() => mounted.unmount());
      container.remove();
    }
  });
});
