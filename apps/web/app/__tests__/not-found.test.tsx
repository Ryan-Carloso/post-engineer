import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const getClaims = vi.hoisted(() => vi.fn());
const createSupabaseClient = vi.hoisted(() => vi.fn());

vi.mock('@/lib/supabase/client', () => ({ createSupabaseClient }));

vi.mock('@/components/ui/app-shell', () => ({
  AppShell: ({ children, selfHosted }: { children: React.ReactNode; selfHosted: boolean }) => (
    <div data-testid="app-shell" data-self-hosted={String(selfHosted)}>
      {children}
    </div>
  ),
}));

vi.mock('@/components/not-found-view', async () => {
  const { useSignedIn } = await import('@/components/session-gate');
  return {
    NotFoundView: () => <div data-testid="not-found-view" data-signed-in={String(useSignedIn())} />,
  };
});

const isSelfHosted = vi.hoisted(() => vi.fn(() => false));

vi.mock('@/lib/self-hosted', () => ({ isSelfHosted }));

import NotFound, { metadata } from '../not-found';

describe('app/not-found', () => {
  beforeEach(() => {
    getClaims.mockReset();
    createSupabaseClient.mockReset();
    createSupabaseClient.mockImplementation(() => ({ auth: { getClaims } }));
  });

  it('renders the signed-out 404 view without a shell when there is no session', async () => {
    getClaims.mockResolvedValue({
      data: { claims: {} },
      error: { name: 'AuthSessionMissingError', message: 'missing' },
    });
    render(<NotFound />);

    expect(await screen.findByTestId('not-found-view')).toHaveAttribute('data-signed-in', 'false');
    expect(screen.queryByTestId('app-shell')).toBeNull();
  });

  it('renders the signed-in 404 view inside the app shell when a subject claim exists', async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: 'user-1' } }, error: null });
    render(<NotFound />);

    await waitFor(() => {
      expect(screen.getByTestId('not-found-view')).toHaveAttribute('data-signed-in', 'true');
    });
    expect(screen.getByTestId('app-shell')).toContainElement(screen.getByTestId('not-found-view'));
  });

  it('logs only a non-transient auth failure as an error, with scrubbed fields', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    getClaims.mockResolvedValue({
      data: null,
      error: { name: 'AuthApiError', message: 'boom', status: 400 },
    });
    render(<NotFound />);

    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledWith('[not-found] getClaims failed, rendering signed out', {
        name: 'AuthApiError',
        status: 400,
      });
    });
    expect(warnSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('warns instead of erroring on a transient auth failure', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    getClaims.mockResolvedValue({
      data: null,
      error: { name: 'AuthRetryableFetchError', message: 'network', status: 503 },
    });
    render(<NotFound />);

    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalledWith('[not-found] getClaims failed, rendering signed out', {
        name: 'AuthRetryableFetchError',
        status: 503,
      });
    });
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('stays quiet when the session is simply missing', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    getClaims.mockResolvedValue({
      data: null,
      error: { name: 'AuthSessionMissingError', message: 'missing' },
    });
    render(<NotFound />);

    await waitFor(() => {
      expect(screen.getByTestId('not-found-view')).toHaveAttribute('data-signed-in', 'false');
    });
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('passes the self-hosted flag through to the shell', async () => {
    isSelfHosted.mockReturnValueOnce(true);
    getClaims.mockResolvedValue({ data: { claims: { sub: 'user-1' } }, error: null });
    render(<NotFound />);

    await waitFor(() => {
      expect(screen.getByTestId('app-shell')).toHaveAttribute('data-self-hosted', 'true');
    });
  });

  it('renders signed out and warns when getClaims rejects with a transient error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    getClaims.mockRejectedValue({ name: 'AuthRetryableFetchError', message: 'secret', status: 503 });
    render(<NotFound />);

    await waitFor(() => {
      expect(warnSpy).toHaveBeenCalledWith('[not-found] getClaims failed, rendering signed out', {
        name: 'AuthRetryableFetchError',
        status: 503,
      });
    });
    expect(screen.getByTestId('not-found-view')).toHaveAttribute('data-signed-in', 'false');
    expect(screen.queryByTestId('app-shell')).toBeNull();
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('does not log when getClaims rejects after unmount', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const deferred: { reject: (reason: unknown) => void } = { reject: () => undefined };
    getClaims.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          deferred.reject = reject;
        }),
    );
    const { unmount } = render(<NotFound />);
    await waitFor(() => {
      expect(getClaims).toHaveBeenCalledOnce();
    });
    unmount();
    deferred.reject({ name: 'AuthApiError', message: 'late', status: 400 });
    await Promise.resolve();
    await Promise.resolve();

    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('renders signed out when creating the supabase client throws synchronously', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    createSupabaseClient.mockImplementation(() => {
      throw new Error('missing env secret');
    });
    render(<NotFound />);

    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledWith('[not-found] getClaims failed, rendering signed out', {
        name: 'Error',
        status: null,
      });
    });
    expect(screen.getByTestId('not-found-view')).toHaveAttribute('data-signed-in', 'false');
    expect(screen.queryByTestId('app-shell')).toBeNull();
    expect(warnSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('keeps the 404 page out of search indexes', () => {
    expect(metadata.robots).toEqual({ index: false });
  });
});
