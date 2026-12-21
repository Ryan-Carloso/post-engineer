import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import userEvent from '@testing-library/user-event';

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string) => key;
  return { useI18n: () => ({ t, locale: 'en', setLocale: vi.fn() }) };
});

vi.mock('@/lib/session-expiry', () => ({
  notifyIfSessionExpired: vi.fn(),
}));

import { CredentialConnectView } from '../onboarding-credential-connect';
import type { CredentialProvider } from '../onboarding-connect-config';
import { notifyIfSessionExpired } from '@/lib/session-expiry';

function renderConnect(provider: CredentialProvider) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CredentialConnectView provider={provider} connected={false} />
    </QueryClientProvider>,
  );
}

function stubConnectResponse(status: number, body: unknown) {
  const fetchMock = vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function submitHashnodeWithTokenOnly() {
  const user = userEvent.setup();
  await user.type(screen.getByTestId('hashnode-password-input'), 'pat-1');
  await user.click(screen.getByTestId('hashnode-connect-button'));
}

async function submitDevtoWithApiKeyOnly() {
  const user = userEvent.setup();
  await user.type(screen.getByTestId('devto-password-input'), 'devto-key-1');
  await user.click(screen.getByTestId('devto-connect-button'));
}

describe('CredentialConnectView handle requirement', () => {
  beforeEach(() => {
    vi.mocked(notifyIfSessionExpired).mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not require the Hashnode publication, but still requires the token', () => {
    renderConnect('hashnode');
    expect(screen.getByTestId('hashnode-handle-input')).not.toBeRequired();
    expect(screen.getByTestId('hashnode-password-input')).toBeRequired();
  });

  it('still requires the handle for other credential providers', () => {
    renderConnect('bluesky');
    expect(screen.getByTestId('bluesky-handle-input')).toBeRequired();
    expect(screen.getByTestId('bluesky-password-input')).toBeRequired();
  });
});

describe('CredentialConnectView Hashnode 401 handling', () => {
  beforeEach(() => {
    vi.mocked(notifyIfSessionExpired).mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not treat a rejected Hashnode token as a session expiry', async () => {
    stubConnectResponse(401, { success: false, error: 'Hashnode rejected the token.', code: 'HASHNODE_TOKEN_REJECTED' });
    renderConnect('hashnode');
    await submitHashnodeWithTokenOnly();
    await waitFor(() => {
      expect(screen.getByTestId('hashnode-connect-error')).toHaveTextContent('accounts.hashnodeErrorToken');
    });
    expect(notifyIfSessionExpired).not.toHaveBeenCalled();
  });

  it('only suppresses the exact 401 token-rejection shape', async () => {
    stubConnectResponse(400, { success: false, error: 'Hashnode rejected the token.', code: 'HASHNODE_TOKEN_REJECTED' });
    renderConnect('hashnode');
    await submitHashnodeWithTokenOnly();
    await waitFor(() => {
      expect(screen.getByTestId('hashnode-connect-error')).toHaveTextContent('accounts.hashnodeErrorToken');
    });
    expect(notifyIfSessionExpired).toHaveBeenCalledTimes(1);
    expect(notifyIfSessionExpired).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
  });

  it('still notifies on a session-expiry 401 with no error code', async () => {
    stubConnectResponse(401, { success: false, error: 'Authentication required.', errorId: 'error-1' });
    renderConnect('hashnode');
    await submitHashnodeWithTokenOnly();
    await waitFor(() => {
      expect(screen.getByTestId('hashnode-connect-error')).toHaveTextContent('accounts.hashnodeErrorFailed');
    });
    expect(notifyIfSessionExpired).toHaveBeenCalledTimes(1);
    expect(notifyIfSessionExpired).toHaveBeenCalledWith(expect.objectContaining({ status: 401 }));
  });

  it('still notifies on a 401 carrying any code other than the token rejection', async () => {
    stubConnectResponse(401, { success: false, error: 'Hashnode connect failed.', code: 'HASHNODE_CONNECT_FAILED' });
    renderConnect('hashnode');
    await submitHashnodeWithTokenOnly();
    await waitFor(() => {
      expect(screen.getByTestId('hashnode-connect-error')).toHaveTextContent('accounts.hashnodeErrorFailed');
    });
    expect(notifyIfSessionExpired).toHaveBeenCalledTimes(1);
    expect(notifyIfSessionExpired).toHaveBeenCalledWith(expect.objectContaining({ status: 401 }));
  });
});

describe('CredentialConnectView per-provider credential rejection copy', () => {
  beforeEach(() => {
    vi.mocked(notifyIfSessionExpired).mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the Dev.to rejected-credential copy when Dev.to rejects the API key', async () => {
    stubConnectResponse(401, { success: false, error: 'Dev.to rejected the API key.', code: 'DEVTO_CREDENTIAL_REJECTED' });
    renderConnect('devto');
    await submitDevtoWithApiKeyOnly();
    await waitFor(() => {
      expect(screen.getByTestId('devto-connect-error')).toHaveTextContent('accounts.devtoCredentialRejected');
    });
  });

  it('shows the generic Dev.to error for another provider rejection code', async () => {
    stubConnectResponse(401, { success: false, error: 'Invalid Hive username or posting key.', code: 'THREESPEAK_CREDENTIAL_REJECTED' });
    renderConnect('devto');
    await submitDevtoWithApiKeyOnly();
    await waitFor(() => {
      expect(screen.getByTestId('devto-connect-error')).toHaveTextContent('accounts.devtoConnectError');
    });
  });
});
