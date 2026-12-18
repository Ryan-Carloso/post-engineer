import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';

const getClaims = vi.fn();

function claimsFor(sub: string): { claims: { sub: string }; header: { alg: string }; signature: Uint8Array } {
  return { claims: { sub }, header: { alg: 'ES256' }, signature: new Uint8Array() };
}

vi.mock('@/lib/supabase/client', () => ({
  createSupabaseClient: () => ({ auth: { getClaims } }),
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

import RecipesLayout from '../layout';
import { useSignedIn } from '@/components/session-gate';

function Probe(): React.ReactElement {
  return <p>{useSignedIn() ? 'signed-in' : 'signed-out'}</p>;
}

describe('/recipes session gate', () => {
  beforeEach(() => {
    getClaims.mockReset();
  });

  it('starts on the public frame before the browser client answers', () => {
    getClaims.mockReturnValue(new Promise(() => {}));
    render(<RecipesLayout><p>content</p></RecipesLayout>);
    expect(screen.getByTestId('site-footer')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '← Post Engineer' })).toHaveAttribute('href', '/');
    expect(screen.queryByTestId('app-shell')).not.toBeInTheDocument();
  });

  it('switches a visitor with claims to the AppShell and keeps the self-hosted flag', async () => {
    getClaims.mockResolvedValue({ data: claimsFor('u1'), error: null });
    render(<RecipesLayout><Probe /></RecipesLayout>);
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
    render(<RecipesLayout><Probe /></RecipesLayout>);
    await act(async () => {});
    expect(screen.getByText('signed-out')).toBeInTheDocument();
    expect(screen.getByTestId('site-footer')).toBeInTheDocument();
    expect(screen.queryByTestId('app-shell')).not.toBeInTheDocument();
  });

  it('treats verified claims with an empty subject as signed out', async () => {
    getClaims.mockResolvedValue({ data: claimsFor(''), error: null });
    render(<RecipesLayout><Probe /></RecipesLayout>);
    await act(async () => {});
    expect(screen.getByText('signed-out')).toBeInTheDocument();
    expect(screen.queryByTestId('app-shell')).not.toBeInTheDocument();
  });

  it('treats a visitor with no session cookie as signed out without logging', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    getClaims.mockResolvedValue({ data: null, error: null });
    render(<RecipesLayout><Probe /></RecipesLayout>);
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
    render(<RecipesLayout><Probe /></RecipesLayout>);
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
    render(<RecipesLayout><Probe /></RecipesLayout>);
    await act(async () => {});
    expect(screen.getByText('signed-out')).toBeInTheDocument();
    expect(consoleError).toHaveBeenCalledWith('[recipes] getClaims failed, rendering signed out', { name: 'Error', status: null });
    consoleError.mockRestore();
  });
});
