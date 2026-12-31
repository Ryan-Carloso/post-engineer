import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';

const h = vi.hoisted(() => ({
  searchParams: '',
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(h.searchParams),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: ComponentProps<'a'> & { href: string }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

import ConnectConfirmPage from '../page';

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  h.searchParams = 'state=pending-1&provider=Instagram&flow=flow-1';
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(window, 'close').mockImplementation(() => undefined);
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ConnectConfirmPage (#1453)', () => {
  it('shows the pending account by name and saves on confirm', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, {
          success: true,
          provider: 'instagram',
          displayName: 'Instagram',
          accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, {
          success: true,
          accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }],
        }),
      );

    render(<ConnectConfirmPage />);

    expect(await screen.findByText('alice')).toBeInTheDocument();
    expect(screen.getByText('accounts.connectConfirmTitle')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'accounts.connectConfirmSubmit' }));

    await waitFor(() => {
      expect(screen.getByText('accounts.connectConfirmConnected')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith('/api/account/connect/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'pending-1', action: 'confirm' }),
    });
  });

  it('shows the expired state when the pending confirmation is gone', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(410, { success: false, code: 'OAUTH_CONFIRMATION_EXPIRED' }),
    );

    render(<ConnectConfirmPage />);

    expect(await screen.findByText('accounts.connectConfirmExpired')).toBeInTheDocument();
  });

  it('uses the plain title when no provider param is present', async () => {
    h.searchParams = 'state=pending-1';
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { success: true, accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }] }),
    );
    render(<ConnectConfirmPage />);
    expect(await screen.findByText('alice')).toBeInTheDocument();
    expect(screen.getByText('accounts.connectConfirmTitlePlain')).toBeInTheDocument();
  });

  it('shows the expired state without fetching when the state param is missing', async () => {
    h.searchParams = 'provider=Instagram';
    render(<ConnectConfirmPage />);
    expect(await screen.findByText('accounts.connectConfirmExpired')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the failure state when loading fails, answers an error, or returns no accounts', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'));
    const first = render(<ConnectConfirmPage />);
    expect(await screen.findByText('accounts.connectConfirmFailed')).toBeInTheDocument();
    first.unmount();

    fetchMock.mockResolvedValueOnce(jsonResponse(500, { success: false }));
    const second = render(<ConnectConfirmPage />);
    expect(await screen.findByText('accounts.connectConfirmFailed')).toBeInTheDocument();
    second.unmount();

    fetchMock.mockResolvedValueOnce(jsonResponse(200, { success: true, accounts: [] }));
    render(<ConnectConfirmPage />);
    expect(await screen.findByText('accounts.connectConfirmFailed')).toBeInTheDocument();
  });

  it('falls back to the provider account id when the account has no name', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { success: true, accounts: [{ providerAccountId: 'ig-9', accountName: null }] }),
    );
    render(<ConnectConfirmPage />);
    expect(await screen.findByText('ig-9')).toBeInTheDocument();
  });

  it('discards the account on cancel and shows the cancelled state', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, { success: true, accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }] }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { success: true, cancelled: true }));
    render(<ConnectConfirmPage />);
    expect(await screen.findByText('alice')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'accounts.connectConfirmCancel' }));

    await waitFor(() => {
      expect(screen.getByText('accounts.connectConfirmCancelled')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenLastCalledWith('/api/account/connect/confirm', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: 'pending-1', action: 'cancel' }),
    });
  });

  it('shows the failure state when saving throws', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, { success: true, accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }] }),
      )
      .mockRejectedValueOnce(new Error('network down'));
    render(<ConnectConfirmPage />);
    expect(await screen.findByText('alice')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'accounts.connectConfirmSubmit' }));

    await waitFor(() => {
      expect(screen.getByText('accounts.connectConfirmFailed')).toBeInTheDocument();
    });
  });

  it('closes the window from the done state', async () => {
    const closeSpy = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, { success: true, accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }] }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, { success: true, accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }] }),
      );
    render(<ConnectConfirmPage />);
    expect(await screen.findByText('alice')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'accounts.connectConfirmSubmit' }));
    expect(await screen.findByText('accounts.connectConfirmConnected')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'accounts.connectConfirmClose' }));
    expect(closeSpy).toHaveBeenCalled();
  });

  it('shows the failure state when saving fails', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, { success: true, accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }] }),
      )
      .mockResolvedValueOnce(jsonResponse(410, { success: false, code: 'OAUTH_CONFIRMATION_EXPIRED' }));
    render(<ConnectConfirmPage />);
    expect(await screen.findByText('alice')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'accounts.connectConfirmSubmit' }));

    await waitFor(() => {
      expect(screen.getByText('accounts.connectConfirmExpired')).toBeInTheDocument();
    });
  });

  it('disables both buttons while saving and ignores a second submit', async () => {
    const postDeferred: { resolve: ((value: Response) => void) | null } = { resolve: null };
    const postPromise = new Promise<Response>((resolve) => {
      postDeferred.resolve = resolve;
    });
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(200, { success: true, accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }] }),
      )
      .mockReturnValueOnce(postPromise);
    render(<ConnectConfirmPage />);
    expect(await screen.findByText('alice')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'accounts.connectConfirmSubmit' }));

    const savingButton = await screen.findByRole('button', { name: 'accounts.connectConfirmSaving' });
    expect(savingButton).toBeDisabled();
    fireEvent.click(savingButton);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    if (postDeferred.resolve === null) throw new Error('expected a pending POST');
    postDeferred.resolve(jsonResponse(200, { success: true, accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }] }));
    await waitFor(() => {
      expect(screen.getByText('accounts.connectConfirmConnected')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('still completes the confirmation when notifying the opener or storing the result fails', async () => {
    Object.defineProperty(window, 'opener', {
      configurable: true,
      value: {
        postMessage: () => {
          throw new Error('opener severed');
        },
      },
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage full');
    });
    try {
      fetchMock
        .mockResolvedValueOnce(
          jsonResponse(200, { success: true, accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }] }),
        )
        .mockResolvedValueOnce(
          jsonResponse(200, { success: true, accounts: [{ providerAccountId: 'ig-1', accountName: 'alice' }] }),
        );
      render(<ConnectConfirmPage />);
      expect(await screen.findByText('alice')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'accounts.connectConfirmSubmit' }));

      await waitFor(() => {
        expect(screen.getByText('accounts.connectConfirmConnected')).toBeInTheDocument();
      });
    } finally {
      Object.defineProperty(window, 'opener', { configurable: true, value: null });
    }
  }, 15_000);
});
