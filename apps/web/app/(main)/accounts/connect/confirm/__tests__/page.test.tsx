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
});
