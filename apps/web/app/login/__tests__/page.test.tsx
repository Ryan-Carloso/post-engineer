import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

vi.mock('next/image', () => ({
  default: ({ alt, ...props }: React.ComponentProps<'img'>) => <img alt={alt} {...props} />,
}));

const mockSignInWithOAuth = vi.fn();
const mockSignInWithPassword = vi.fn();
const mockSignUp = vi.fn();
const mockGetSession = vi.fn();
const mockOnAuthStateChange = vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } }));
const mockPush = vi.fn();
const mockReplace = vi.fn();
const mockRefresh = vi.fn();
const mockFetch = vi.fn();

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({
    auth: {
      signInWithOAuth: mockSignInWithOAuth,
      signInWithPassword: mockSignInWithPassword,
      signUp: mockSignUp,
      getSession: mockGetSession,
      onAuthStateChange: mockOnAuthStateChange,
    },
  }),
}));

vi.mock('@/lib/ui', () => ({
  INPUT_CLASS: '',
}));

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string) => key;
  return {
    useI18n: () => ({ t, locale: 'pt', setLocale: vi.fn() }),
  };
});

let mockErrorParam: string | null = null;
let mockNextParam: string | null = null;

vi.mock('next/navigation', () => ({
  useSearchParams: () => {
    const params = new URLSearchParams(mockErrorParam === null ? '' : `error=${mockErrorParam}`);
    if (mockNextParam !== null) params.set('next', mockNextParam);
    return params;
  },
  useRouter: () => ({ push: mockPush, replace: mockReplace, refresh: mockRefresh }),
}));

import Login from '../page';
import { GITHUB_STAR_PENDING_KEY, GITHUB_STAR_SEEN_KEY } from '@/components/github-star-prompt';

function createWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }
  Wrapper.displayName = 'LoginWrapper';
  return Wrapper;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockErrorParam = null;
  mockNextParam = null;
  vi.stubEnv('NEXT_PUBLIC_AUTH_RELAY_URL', '');
  mockSignInWithOAuth.mockResolvedValue({ error: null });
  mockSignInWithPassword.mockResolvedValue({ error: null });
  mockGetSession.mockResolvedValue({ data: { session: null }, error: null });
  mockFetch.mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal('fetch', mockFetch);
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('app/login/page — Login', () => {
  it.each(['login.title', 'login.githubButton', 'login.googleButton'])('renders %s', (key) => {
    render(<Login />, { wrapper: createWrapper() });
    expect(screen.getByText(key)).toBeInTheDocument();
  });

  it('never asks a first-time visitor for a GitHub star', () => {
    window.localStorage.removeItem(GITHUB_STAR_SEEN_KEY);
    window.sessionStorage.setItem(GITHUB_STAR_PENDING_KEY, '1');
    render(<Login />, { wrapper: createWrapper() });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('githubStar.title')).not.toBeInTheDocument();
  });

  it('renders the brand logo (not the legacy bolt mark)', () => {
    render(<Login />, { wrapper: createWrapper() });
    expect(screen.getAllByTestId('app-logo')).toHaveLength(1);
  });

  it('clicking Google button calls signInWithOAuth with google', async () => {
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByText('login.googleButton'));
    await waitFor(() => expect(mockSignInWithOAuth).toHaveBeenCalledTimes(1));
    expect(mockSignInWithOAuth.mock.calls[0][0].provider).toBe('google');
  });

  it('disables both buttons but shows redirecting only on the clicked one', async () => {
    mockSignInWithOAuth.mockReturnValue(new Promise(() => {}));
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByText('login.githubButton'));
    await waitFor(() => expect(screen.getAllByText('login.redirecting')).toHaveLength(1));
    expect(screen.getByRole('button', { name: /login\.googleButton/ })).toBeDisabled();
  });

  it('renders terms text', () => {
    render(<Login />, { wrapper: createWrapper() });
    const note = screen.getAllByRole('link', { name: 'footer.terms' })[0].closest('p');
    expect(note?.textContent).toContain('login.agreePrefix');
    expect(note?.textContent).toContain('login.agreeAnd');
    expect(screen.getAllByText('footer.terms').length).toBeGreaterThan(0);
    expect(screen.getAllByText('footer.privacy').length).toBeGreaterThan(0);
  });

  it('clicking login button calls signInWithOAuth', async () => {
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByText('login.githubButton'));
    await waitFor(() => {
      expect(mockSignInWithOAuth).toHaveBeenCalled();
    });
    expect(mockSignInWithOAuth.mock.calls[0][0].provider).toBe('github');
  });

  it('disables button while redirecting', async () => {
    mockSignInWithOAuth.mockReturnValue(new Promise(() => {}));
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByText('login.githubButton'));
    await waitFor(() => {
      expect(screen.getAllByText('login.redirecting').length).toBeGreaterThan(0);
    });
    expect(screen.getByRole('button', { name: /login\.redirecting/ })).toBeDisabled();
  });

  it('re-enables button on error', async () => {
    mockSignInWithOAuth.mockResolvedValueOnce({ error: new Error('fail') });
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByText('login.githubButton'));
    await waitFor(() => {
      expect(screen.getByText('login.githubButton')).toBeTruthy();
    });
    consoleSpy.mockRestore();
  });

  it('terms and privacy are links', () => {
    render(<Login />, { wrapper: createWrapper() });
    const termsLinks = screen.getAllByRole('link', { name: 'footer.terms' });
    expect(termsLinks).toHaveLength(1);
    for (const link of termsLinks) expect(link).toHaveAttribute('href', '/terms');
    const privacyLinks = screen.getAllByRole('link', { name: 'footer.privacy' });
    expect(privacyLinks).toHaveLength(1);
    for (const link of privacyLinks) expect(link).toHaveAttribute('href', '/privacy');
  });

  it('renders locale switcher with the current locale pressed', () => {
    render(<Login />, { wrapper: createWrapper() });
    expect(screen.getByRole('button', { name: 'PT' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'EN' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows cancelled notice after OAuth cancellation', () => {
    mockErrorParam = 'cancelled';
    render(<Login />, { wrapper: createWrapper() });
    expect(screen.getByRole('alert')).toHaveTextContent('login.cancelled');
    expect(screen.getByRole('alert').className).toContain('bg-surface');
  });

  it('shows generic error notice after OAuth failure', () => {
    mockErrorParam = 'auth';
    render(<Login />, { wrapper: createWrapper() });
    expect(screen.getByRole('alert')).toHaveTextContent('login.authError');
    expect(screen.getByRole('alert').className).toContain('bg-brand-soft');
  });

  it('shows no notice without error param', () => {
    render(<Login />, { wrapper: createWrapper() });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('ignores unknown error values', () => {
    mockErrorParam = 'xss"><img>';
    render(<Login />, { wrapper: createWrapper() });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('app/login/page — resolveLoginRedirectUrl', () => {
  const PROD = 'https://post-engineer.com/auth/callback';

  it('localhost without a relay goes straight to its own callback', async () => {
    const { resolveLoginRedirectUrl } = await import('../page');
    expect(resolveLoginRedirectUrl('localhost', 'http://localhost:9999', null)).toBe(
      'http://localhost:9999/auth/callback',
    );
  });

  it('127.0.0.1 keeps a safe next on its own origin callback', async () => {
    const { resolveLoginRedirectUrl } = await import('../page');
    expect(resolveLoginRedirectUrl('127.0.0.1', 'http://127.0.0.1:8787', '/dashboard')).toBe(
      `http://127.0.0.1:8787/auth/callback?next=${encodeURIComponent('/dashboard')}`,
    );
  });

  it('localhost relays through NEXT_PUBLIC_AUTH_RELAY_URL when that var is set', async () => {
    vi.stubEnv('NEXT_PUBLIC_AUTH_RELAY_URL', 'https://post-engineer.com/auth/callback');
    const { resolveLoginRedirectUrl } = await import('../page');
    expect(resolveLoginRedirectUrl('localhost', 'http://localhost:9999', '/dashboard')).toBe(
      `${PROD}?next=${encodeURIComponent('http://localhost:9999/auth/callback')}`,
    );
  });

  it('vercel preview relays through production back to the preview origin', async () => {
    const { resolveLoginRedirectUrl } = await import('../page');
    const origin = 'https://post-enginner-git-fix-abc123-ryan-carlosos-projects.vercel.app';
    const previewCallback = `${origin}/auth/callback`;
    expect(resolveLoginRedirectUrl('post-enginner-git-fix-abc123-ryan-carlosos-projects.vercel.app', origin, null)).toBe(
      `${PROD}?next=${encodeURIComponent(previewCallback)}`,
    );
  });

  it('third-party vercel.app host uses its own callback instead of the preview relay', async () => {
    const { resolveLoginRedirectUrl } = await import('../page');
    expect(resolveLoginRedirectUrl('attacker-app.vercel.app', 'https://attacker-app.vercel.app', null)).toBe(
      'https://attacker-app.vercel.app/auth/callback',
    );
  });

  it('opaque origin (hostname "", origin "null") falls through to the production callback', async () => {
    const { resolveLoginRedirectUrl } = await import('../page');
    expect(resolveLoginRedirectUrl('', 'null', null)).toBe(PROD);
    expect(resolveLoginRedirectUrl('', 'null', '/oauth/authorize')).toBe(
      `${PROD}?next=${encodeURIComponent('/oauth/authorize')}`,
    );
  });

  it('production keeps the plain production callback', async () => {
    const { resolveLoginRedirectUrl } = await import('../page');
    expect(resolveLoginRedirectUrl('post-engineer.com', 'https://post-engineer.com', null)).toBe(PROD);
  });

  it('production preserves a relative next param', async () => {
    const { resolveLoginRedirectUrl } = await import('../page');
    expect(resolveLoginRedirectUrl('post-engineer.com', 'https://post-engineer.com', '/oauth/authorize?x=1')).toBe(
      `${PROD}?next=${encodeURIComponent('/oauth/authorize?x=1')}`,
    );
  });

  it('shows the oauth debug line on localhost as a direct callback', () => {
    render(<Login />, { wrapper: createWrapper() });
    const debug = screen.getByTestId('oauth-redirect-debug');
    expect(debug.textContent).toContain(`${window.location.origin}/auth/callback`);
    expect(debug.textContent).not.toContain('post-engineer.com');
  });

  it('clicking login on localhost uses the origin callback', async () => {
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByText('login.githubButton'));
    await waitFor(() => expect(mockSignInWithOAuth).toHaveBeenCalled());
    const options = mockSignInWithOAuth.mock.calls[0][0].options as { redirectTo: string };
    expect(options.redirectTo).toBe(`${window.location.origin}/auth/callback`);
  });

  it('clicking login on localhost relays when NEXT_PUBLIC_AUTH_RELAY_URL is set', async () => {
    vi.stubEnv('NEXT_PUBLIC_AUTH_RELAY_URL', 'https://post-engineer.com/auth/callback');
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByText('login.githubButton'));
    await waitFor(() => expect(mockSignInWithOAuth).toHaveBeenCalled());
    const options = mockSignInWithOAuth.mock.calls[0][0].options as { redirectTo: string };
    const localCallback = `${window.location.origin}/auth/callback`;
    expect(options.redirectTo).toBe(`${PROD}?next=${encodeURIComponent(localCallback)}`);
  });
});

describe('app/login/page — safeNext', () => {
  it('keeps a relative path that stays on this origin', async () => {
    const { safeNext } = await import('../page');
    expect(safeNext('/oauth/authorize')).toBe('/oauth/authorize');
    expect(safeNext('/dashboard?tab=1#top')).toBe('/dashboard?tab=1#top');
  });

  it('drops a path that leaves the origin or is missing', async () => {
    const { safeNext } = await import('../page');
    expect(safeNext('//evil.com')).toBeNull();
    expect(safeNext('/\\evil.com')).toBeNull();
    expect(safeNext('https://evil.com')).toBeNull();
    expect(safeNext(null)).toBeNull();
  });
});

describe('app/login/page — hydration', () => {
  it('hydrates the server markup without a mismatch and keeps the button usable', async () => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(<Login />);
    document.body.appendChild(container);
    let root: { unmount: () => void } | undefined;
    try {
      expect(container.querySelector('[data-testid="oauth-redirect-debug"]')).toBeNull();

      const recoverableErrors: unknown[] = [];
      root = await act(async () =>
        hydrateRoot(container, <Login />, {
          onRecoverableError: (error) => recoverableErrors.push(error),
        }),
      );

      expect(recoverableErrors).toEqual([]);
      expect(screen.getByTestId('oauth-redirect-debug').textContent).toContain(
        `${window.location.origin}/auth/callback`,
      );
      fireEvent.click(screen.getByText('login.githubButton'));
      await waitFor(() => expect(mockSignInWithOAuth).toHaveBeenCalled());
    } finally {
      const mountedRoot = root;
      if (mountedRoot !== undefined) act(() => mountedRoot.unmount());
      container.remove();
    }
  });
});

describe('app/login/page — shouldShowOAuthDebug', () => {
  it('shows debug on localhost and vercel previews, hides on production', async () => {
    const { shouldShowOAuthDebug } = await import('../page');
    expect(shouldShowOAuthDebug('localhost')).toBe(true);
    expect(shouldShowOAuthDebug('127.0.0.1')).toBe(true);
    expect(shouldShowOAuthDebug('post-enginner-git-fix-abc123-ryan-carlosos-projects.vercel.app')).toBe(true);
    expect(shouldShowOAuthDebug('attacker-app.vercel.app')).toBe(false);
    expect(shouldShowOAuthDebug('post-engineer.com')).toBe(false);
  });
});

describe('app/login/page — hostnameFromOrigin', () => {
  it('returns null for a null origin (server snapshot)', async () => {
    const { hostnameFromOrigin } = await import('../page');
    expect(hostnameFromOrigin(null)).toBeNull();
  });

  it('returns the hostname for a valid origin', async () => {
    const { hostnameFromOrigin } = await import('../page');
    expect(hostnameFromOrigin('http://localhost:3434')).toBe('localhost');
    expect(hostnameFromOrigin('https://post-engineer.com')).toBe('post-engineer.com');
  });

  it('returns null for the opaque origin string "null" instead of throwing', async () => {
    const { hostnameFromOrigin } = await import('../page');
    expect(hostnameFromOrigin('null')).toBeNull();
  });

  it('returns null for a malformed origin instead of throwing', async () => {
    const { hostnameFromOrigin } = await import('../page');
    expect(hostnameFromOrigin('not a url')).toBeNull();
  });
});

describe('app/login/page — password login', () => {
  it('hides the email form behind the other-sign-in-options disclosure', () => {
    render(<Login />, { wrapper: createWrapper() });
    const summary = screen.getByText('login.otherMethodsToggle');
    expect(summary.tagName).toBe('SUMMARY');
    const details = summary.closest('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');
    expect(screen.getByLabelText('login.emailLabel')).not.toBeVisible();
  });

  it('signs in after opening the other-sign-in-options disclosure', () => {
    render(<Login />, { wrapper: createWrapper() });
    const summary = screen.getByText('login.otherMethodsToggle');
    const details = summary.closest('details');
    if (details === null) throw new Error('the email sign-in disclosure is missing');
    details.setAttribute('open', '');
    fireEvent.change(screen.getByLabelText('login.emailLabel'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('login.passwordLabel'), { target: { value: 'correct horse' } });
    fireEvent.click(screen.getByRole('button', { name: 'login.passwordButton' }));
    expect(mockSignInWithPassword).toHaveBeenCalledWith({ email: 'ada@example.com', password: 'correct horse' });
  });

  it('submits a sign-in and never a sign-up', async () => {
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.change(screen.getByLabelText('login.emailLabel'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('login.passwordLabel'), { target: { value: 's3cret-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'login.passwordButton' }));
    await waitFor(() =>
      expect(mockSignInWithPassword).toHaveBeenCalledWith({
        email: 'ada@example.com',
        password: 's3cret-pass',
      }),
    );
    expect(mockSignUp).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /login\.(signUp|signup|register)/i })).not.toBeInTheDocument();
  });

  it('signs in with the password and follows a safe next path', async () => {
    mockNextParam = '/oauth/authorize?x=1';
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.change(screen.getByLabelText('login.emailLabel'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('login.passwordLabel'), { target: { value: 'correct horse' } });
    fireEvent.click(screen.getByRole('button', { name: 'login.passwordButton' }));
    await waitFor(() => expect(mockSignInWithPassword).toHaveBeenCalledWith({
      email: 'ada@example.com',
      password: 'correct horse',
    }));
    expect(mockSignUp).not.toHaveBeenCalled();
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/oauth/authorize?x=1'));
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('shows an accessible error and does not log the email or password', async () => {
    mockSignInWithPassword.mockResolvedValueOnce({
      error: { message: 'Invalid login credentials for ada@example.com password s3cret-pass' },
    });
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.change(screen.getByLabelText('login.emailLabel'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('login.passwordLabel'), { target: { value: 's3cret-pass' } });
    fireEvent.click(screen.getByRole('button', { name: 'login.passwordButton' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('login.passwordError');
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockSignUp).not.toHaveBeenCalled();
    const dumped = consoleSpy.mock.calls.flat().map((part) => String(part)).join('\n');
    expect(dumped).not.toContain('ada@example.com');
    expect(dumped).not.toContain('s3cret-pass');
    consoleSpy.mockRestore();
  });

  it('drops an unsafe next path and lands on the home page', async () => {
    mockNextParam = 'https://evil.example/phish';
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.change(screen.getByLabelText('login.emailLabel'), { target: { value: 'ada@example.com' } });
    fireEvent.change(screen.getByLabelText('login.passwordLabel'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'login.passwordButton' }));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'));
  });
});

describe('app/login/page — signed-in redirect', () => {
  it('redirects a signed-in visitor to the dashboard instead of showing the form', async () => {
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } }, error: null });
    render(<Login />, { wrapper: createWrapper() });
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/'));
  });

  it('redirects a signed-in visitor to a safe next path', async () => {
    mockNextParam = '/oauth/authorize?x=1';
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'user-1' } } }, error: null });
    render(<Login />, { wrapper: createWrapper() });
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/oauth/authorize?x=1'));
  });

  it('does not redirect a signed-out visitor', async () => {
    render(<Login />, { wrapper: createWrapper() });
    await waitFor(() => expect(mockGetSession).toHaveBeenCalled());
    expect(mockReplace).not.toHaveBeenCalled();
    expect(screen.getByText('login.title')).toBeInTheDocument();
  });
});

describe('app/login/page — forgot password', () => {
  it('shows a forgot-password action on the email form', () => {
    render(<Login />, { wrapper: createWrapper() });
    expect(screen.getByRole('button', { name: 'login.forgotPassword' })).toBeInTheDocument();
  });

  it('requests a reset email and confirms it was sent', async () => {
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByRole('button', { name: 'login.forgotPassword' }));
    fireEvent.change(screen.getByLabelText('login.emailLabel'), { target: { value: 'ada@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'login.resetButton' }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/auth/reset-password');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ email: 'ada@example.com' });
    expect(await screen.findByText('login.resetSent')).toBeInTheDocument();
    expect(mockSignInWithPassword).not.toHaveBeenCalled();
  });

  it('shows an error and stays on the reset form when the request fails', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 500 });
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByRole('button', { name: 'login.forgotPassword' }));
    fireEvent.change(screen.getByLabelText('login.emailLabel'), { target: { value: 'ada@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'login.resetButton' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('login.resetError');
    expect(screen.queryByText('login.resetSent')).not.toBeInTheDocument();
  });

  it('goes back to the sign-in form from the reset form', async () => {
    render(<Login />, { wrapper: createWrapper() });
    fireEvent.click(screen.getByRole('button', { name: 'login.forgotPassword' }));
    fireEvent.click(screen.getByRole('button', { name: 'login.backToSignIn' }));
    expect(await screen.findByRole('button', { name: 'login.passwordButton' })).toBeInTheDocument();
  });
});
