import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';

const getClaims = vi.fn();
const serverSignedIn = vi.fn();

function claimsFor(sub: string): { claims: { sub: string }; header: { alg: string }; signature: Uint8Array } {
  return { claims: { sub }, header: { alg: 'ES256' }, signature: new Uint8Array() };
}

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({ auth: { getClaims } }),
}));

vi.mock('@/lib/server-signed-in', () => ({
  serverSignedIn: (scope: string) => serverSignedIn(scope),
}));

vi.mock('@/components/ui/app-shell', () => ({
  AppShell: ({ children, selfHosted }: { children: React.ReactNode; selfHosted?: boolean }) => (
    <div data-testid="app-shell" data-self-hosted={String(selfHosted)}>
      {children}
    </div>
  ),
}));

vi.mock('@/components/site-footer', () => ({
  default: () => <div data-testid="site-footer" />,
}));

vi.mock('@/lib/self-hosted', () => ({
  isSelfHosted: () => true,
}));

import { I18nProvider } from '@/lib/i18n/provider';
import RecipesLayout from '../layout';
import { useSignedIn } from '@/components/session-gate';

function Probe(): React.ReactElement {
  return <p>{useSignedIn() ? 'signed-in' : 'signed-out'}</p>;
}

async function renderLayout(children: React.ReactNode = <Probe />): Promise<void> {
  render(<I18nProvider>{await RecipesLayout({ children })}</I18nProvider>);
}

describe('/recipes session gate', () => {
  beforeEach(() => {
    getClaims.mockReset();
    serverSignedIn.mockReset();
    serverSignedIn.mockResolvedValue(false);
  });

  it('starts on the public frame when the server verdict is signed out, before the browser client answers', async () => {
    getClaims.mockReturnValue(new Promise(() => {}));
    await renderLayout(<p>content</p>);
    expect(screen.getByTestId('site-footer')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← Post Engineer' })).toHaveAttribute('href', '/');
    expect(screen.queryByTestId('app-shell')).not.toBeInTheDocument();
  });

  it('starts on the app shell when the server verdict is signed in, before the browser client answers', async () => {
    serverSignedIn.mockResolvedValue(true);
    getClaims.mockReturnValue(new Promise(() => {}));
    await renderLayout();
    const shell = screen.getByTestId('app-shell');
    expect(shell).toHaveAttribute('data-self-hosted', 'true');
    expect(shell).toContainElement(screen.getByText('signed-in'));
    expect(screen.queryByTestId('site-footer')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '← Post Engineer' })).not.toBeInTheDocument();
  });

  it('flips to the public frame when client revalidation disagrees with a signed-in server verdict', async () => {
    serverSignedIn.mockResolvedValue(true);
    getClaims.mockResolvedValue({
      data: null,
      error: { name: 'AuthSessionMissingError', message: 'Auth session missing!' },
    });
    await renderLayout();
    expect(await screen.findByTestId('site-footer')).toBeInTheDocument();
    expect(screen.getByText('signed-out')).toBeInTheDocument();
    expect(screen.queryByTestId('app-shell')).not.toBeInTheDocument();
  });

  it('switches a visitor with claims to the AppShell and keeps the self-hosted flag', async () => {
    getClaims.mockResolvedValue({ data: claimsFor('u1'), error: null });
    await renderLayout();
    const shell = await screen.findByTestId('app-shell');
    expect(shell).toHaveAttribute('data-self-hosted', 'true');
    expect(shell).toContainElement(screen.getByText('signed-in'));
    expect(screen.queryByTestId('site-footer')).not.toBeInTheDocument();
  });

  it('keeps a visitor without a session on the public frame', async () => {
    getClaims.mockResolvedValue({
      data: null,
      error: { name: 'AuthSessionMissingError', message: 'Auth session missing!' },
    });
    await renderLayout();
    await act(async () => {});
    expect(screen.getByText('signed-out')).toBeInTheDocument();
    expect(screen.getByTestId('site-footer')).toBeInTheDocument();
    expect(screen.queryByTestId('app-shell')).not.toBeInTheDocument();
  });

  it('treats verified claims with an empty subject as signed out', async () => {
    getClaims.mockResolvedValue({ data: claimsFor(''), error: null });
    await renderLayout();
    await act(async () => {});
    expect(screen.getByText('signed-out')).toBeInTheDocument();
    expect(screen.queryByTestId('app-shell')).not.toBeInTheDocument();
  });

  it('treats a visitor with no session cookie as signed out without logging', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    getClaims.mockResolvedValue({ data: null, error: null });
    await renderLayout();
    await act(async () => {});
    expect(screen.getByText('signed-out')).toBeInTheDocument();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('logs a real auth error and keeps the public frame', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    getClaims.mockResolvedValue({
      data: claimsFor('u1'),
      error: { name: 'AuthApiError', message: 'boom' },
    });
    await renderLayout();
    await act(async () => {});
    expect(screen.getByText('signed-out')).toBeInTheDocument();
    expect(consoleError).toHaveBeenCalledWith('[recipes] getClaims failed, rendering signed out', {
      name: 'AuthApiError',
      status: null,
    });
    consoleError.mockRestore();
  });

  it('logs a thrown browser client failure and keeps the public frame', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('network down');
    getClaims.mockRejectedValue(failure);
    await renderLayout();
    await act(async () => {});
    expect(screen.getByText('signed-out')).toBeInTheDocument();
    expect(consoleError).toHaveBeenCalledWith('[recipes] getClaims failed, rendering signed out', { name: 'Error', status: null });
    consoleError.mockRestore();
  });
});
