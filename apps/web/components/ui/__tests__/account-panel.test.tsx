import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const { assignMock, signOutMock, resetMock } = vi.hoisted(() => ({
  assignMock: vi.fn(),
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
  default: ({ alt, unoptimized, ...props }: React.ComponentProps<'img'> & { unoptimized?: boolean }) => (
    <img alt={alt} data-unoptimized={unoptimized === true ? 'true' : undefined} {...props} />
  ),
}));

vi.mock('next/navigation', () => ({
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
  INPUT_CLASS: '',
  ProfileIcon: () => <span data-testid="icon-profile" />,
  KeyIcon: () => <span data-testid="icon-key" />,
  WhatsAppIcon: () => <span data-testid="icon-whatsapp" />,
  GitHubIcon: () => <span data-testid="icon-github" />,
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

import { AccountPanel } from '../account-panel';
import { useSessionQuery } from '@/lib/api';

function createWrapper(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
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
  vi.stubGlobal('location', { ...window.location, assign: assignMock });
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

  it('shows the signed-in avatar straight from its host, without the optimizer', () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    const avatar = screen.getByRole('img', { name: 'Test User' });
    expect(avatar).toHaveAttribute('src', 'https://example.com/avatar.png');
    expect(avatar).toHaveAttribute('data-unoptimized', 'true');
  });

  it('shows who is signed in without linking to the page it is on', () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    const card = screen.getByTestId('profile-user-card');
    expect(card).toHaveTextContent('Test User');
    expect(card.closest('a')).toBeNull();
  });


  it('renders the build version without requesting it', () => {
    vi.stubEnv('VERSION', '1.8.0');
    vi.stubEnv('PR_NUMBER', '');
    vi.stubEnv('BUILD', '502');
    render(<AccountPanel />, { wrapper: createWrapper() });
    expect(screen.getByTestId('version-badge')).toHaveTextContent('BETA - 1.8.0 (502)');
    expect(mockFetch).not.toHaveBeenCalledWith('/api/version', expect.anything());
  });




  it('names an account without a display name instead of a provider brand', () => {
    vi.mocked(useSessionQuery).mockReturnValue({
      data: { ...SESSION_USER, user_metadata: {} },
      isLoading: false,
    } as never);
    render(<AccountPanel />, { wrapper: createWrapper() });
    expect(screen.getByTestId('profile-user-card')).toHaveTextContent('account.unnamed');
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
    expect(assignMock).toHaveBeenCalledWith('/login');
  });

  it.each([
    ['this device', () => fireEvent.click(screen.getByTitle('nav.signOut'))],
    [
      'all devices',
      () => {
        fireEvent.click(screen.getByTestId('sign-out-all-button'));
        fireEvent.click(screen.getByTestId('sign-out-all-confirm'));
      },
    ],
  ])('forgets the data of the account when signing out of %s', async (_label, signOut) => {
    const client = new QueryClient();
    client.setQueryData(['posts'], [{ id: 'post-1' }]);
    render(<AccountPanel />, { wrapper: createWrapper(client) });
    signOut();
    await waitFor(() => {
      expect(assignMock).toHaveBeenCalledWith('/login');
    });
    expect(client.getQueryData(['posts'])).toBeUndefined();
  });

  it('does not reset PostHog on sign-out in development without the opt-in', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('NEXT_PUBLIC_POSTHOG_SEND_IN_DEVELOPMENT', undefined);
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTitle('nav.signOut'));
    await waitFor(() => {
      expect(assignMock).toHaveBeenCalledWith('/login');
    });
    expect(resetMock).not.toHaveBeenCalled();
  });

  it('does not reset PostHog when local sign-out fails', async () => {
    signOutMock.mockResolvedValueOnce({ error: { message: 'network down' } });
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTitle('nav.signOut'));
    await waitFor(() => {
      expect(assignMock).toHaveBeenCalledWith('/login');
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
      expect(assignMock).toHaveBeenCalledWith('/login');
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
    expect(assignMock).toHaveBeenCalledWith('/login');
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
    expect(assignMock).not.toHaveBeenCalled();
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
    expect(assignMock).not.toHaveBeenCalled();
    expect(resetMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('sign-out-all-confirm')).toBeEnabled();
    expect(screen.getByTestId('sign-out-all-cancel')).toBeEnabled();
  });

  it('says that keys and apps stay active, and ends them before the sign-out only when asked', async () => {
    const fetchMock = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    expect(screen.getByText('account.revokeAccessHint')).toBeInTheDocument();
    expect(screen.getByLabelText('account.revokeAccessOption')).not.toBeChecked();
    fireEvent.click(screen.getByLabelText('account.revokeAccessOption'));
    fireEvent.click(screen.getByTestId('sign-out-all-confirm'));

    await waitFor(() => expect(assignMock).toHaveBeenCalledWith('/login'));
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/account/revoke-access', { method: 'POST' });
    expect(fetchMock.mock.invocationCallOrder[0]).toBeLessThan(signOutMock.mock.invocationCallOrder[0] ?? 0);
    vi.unstubAllGlobals();
  });

  it('keeps the session when the keys and apps could not be ended, so the person can try again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    fireEvent.click(screen.getByLabelText('account.revokeAccessOption'));
    fireEvent.click(screen.getByTestId('sign-out-all-confirm'));

    expect(await screen.findByTestId('sign-out-all-error')).toHaveTextContent('account.revokeAccessError');
    expect(signOutMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('sign-out-all-confirm')).toBeEnabled();
    vi.unstubAllGlobals();
  });

  it('starts unticked again after the dialog was cancelled', () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    fireEvent.click(screen.getByLabelText('account.revokeAccessOption'));
    fireEvent.click(screen.getByTestId('sign-out-all-cancel'));
    fireEvent.click(screen.getByTestId('sign-out-all-button'));
    expect(screen.getByLabelText('account.revokeAccessOption')).not.toBeChecked();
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
      expect(assignMock).toHaveBeenCalledWith('/login');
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

  it('focuses cancel on open and returns focus to the trigger on close', () => {
    render(<AccountPanel />, { wrapper: createWrapper() });
    const trigger = screen.getByTestId('sign-out-all-button');
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(screen.getByTestId('sign-out-all-cancel'));

    fireEvent.click(screen.getByTestId('sign-out-all-cancel'));
    expect(screen.queryByTestId('sign-out-all-dialog')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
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
    expect(document.activeElement).toBe(screen.getByLabelText('account.revokeAccessOption'));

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
    expect(screen.queryByTestId('profile-user-card')).not.toBeInTheDocument();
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
      expect(container.querySelector('[data-testid="profile-user-card"]')).not.toBeNull();
    } finally {
      const mounted = root;
      if (mounted !== undefined) act(() => mounted.unmount());
      container.remove();
    }
  });
});
