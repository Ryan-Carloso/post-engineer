import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('@/lib/account-card-telemetry', () => ({
  reportAccountDisconnectFailed: vi.fn(),
  reportAccountCardDisplay: vi.fn(),
}));

vi.mock('@/lib/i18n/provider', () => {
  const t = (key: string) => key;
  return { useI18n: () => ({ t, locale: 'pt', setLocale: vi.fn() }) };
});

vi.mock('@/lib/api', () => ({
  useDisconnectAccountMutation: vi.fn(() => ({ mutateAsync: vi.fn().mockResolvedValue({ success: true }), isPending: false })),
}));

vi.mock('@/lib/social-accounts-queries', () => ({
  useHashnodeAccountsQuery: vi.fn(),
}));

vi.mock('@/lib/session-expiry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/session-expiry')>()),
  notifyIfSessionExpired: vi.fn(),
}));

import { HashnodeAccountsSection } from '../hashnode-accounts-section';
import { useDisconnectAccountMutation } from '@/lib/api';
import { useHashnodeAccountsQuery } from '@/lib/social-accounts-queries';
import { notifyIfSessionExpired } from '@/lib/session-expiry';

const PAT = 'hn_pat_supersecret_token_123';
const PUBLICATION_ID = '6612a1b2c3d4e5f60718293a';
const refetch = vi.fn();

const SINGLE = [{ id: PUBLICATION_ID, title: 'Alice Writes', url: 'https://blog.alice.dev', host: 'blog.alice.dev' }];
const MULTIPLE = [
  ...SINGLE,
  { id: 'pub-2', title: 'Second Blog', url: 'https://second.dev', host: 'second.dev' },
];

function accounts(list: Array<Record<string, unknown>>): void {
  vi.mocked(useHashnodeAccountsQuery, { partial: true }).mockReturnValue({
    data: { authenticated: true, accounts: list as never },
    isLoading: false,
    error: null,
    refetch,
  });
}

function stubFetch(...responses: Array<[number, unknown]>) {
  let index = 0;
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    const [status, body] = responses[Math.min(index, responses.length - 1)] as [number, unknown];
    index += 1;
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function requestBodyAt(fetchMock: ReturnType<typeof vi.fn>, index: number): unknown {
  const init = fetchMock.mock.calls[index]?.[1] as RequestInit | undefined;
  if (init === undefined) throw new Error(`missing request init at ${index}`);
  return JSON.parse(String(init.body)) as unknown;
}

function openDialogAndFill(pat = PAT): void {
  fireEvent.click(screen.getByRole('button', { name: 'accounts.connectFirst' }));
  fireEvent.change(screen.getByTestId('hashnode-pat-input'), { target: { value: pat } });
}

beforeEach(() => {
  vi.clearAllMocks();
  accounts([]);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HashnodeAccountsSection', () => {
  it('opens the connect dialog with the Pro requirement and disabled actions while blank', () => {
    render(<HashnodeAccountsSection />);
    expect(screen.getByText('accounts.hashnodeLabel')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'accounts.connectFirst' }));
    expect(screen.getByRole('dialog')).toHaveAccessibleName('accounts.hashnodeConnectTitle');
    expect(screen.getByText('accounts.hashnodeProNotice')).toBeInTheDocument();
    expect(screen.getByText('accounts.hashnodeSecurityHint')).toBeInTheDocument();
    expect(screen.getByTestId('hashnode-connect-button')).toBeDisabled();
    expect(screen.getByTestId('hashnode-load-publications-button')).toBeDisabled();
    fireEvent.change(screen.getByTestId('hashnode-pat-input'), { target: { value: `  ${PAT}  ` } });
    expect(screen.getByTestId('hashnode-load-publications-button')).toBeEnabled();
    expect(screen.getByTestId('hashnode-connect-button')).toBeEnabled();
  });

  it('auto-selects a single publication, connects with it and closes the dialog', async () => {
    const fetchMock = stubFetch(
      [200, { success: true, publications: SINGLE }],
      [200, {
        success: true,
        accountId: 'row-1',
        publicationId: PUBLICATION_ID,
        publicationTitle: 'Alice Writes',
        publicationUrl: 'https://blog.alice.dev',
        publicationHost: 'blog.alice.dev',
      }],
    );
    render(<HashnodeAccountsSection />);
    openDialogAndFill();
    fireEvent.click(screen.getByTestId('hashnode-load-publications-button'));
    await waitFor(() => expect(screen.getByTestId('hashnode-publication-select')).toBeInTheDocument());
    expect(screen.getByRole('combobox', { name: 'accounts.hashnodePublicationsLabel' })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('hashnode-connect-button'));
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/hashnode-connect/publications');
    expect(requestBodyAt(fetchMock, 0)).toEqual({ pat: PAT });
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/hashnode-connect');
    expect(requestBodyAt(fetchMock, 1)).toEqual({
      pat: PAT,
      publication: PUBLICATION_ID,
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('requires an explicit selection when there are several publications', async () => {
    const user = userEvent.setup();
    const fetchMock = stubFetch(
      [200, { success: true, publications: MULTIPLE }],
      [200, {
        success: true,
        accountId: 'row-1',
        publicationId: 'pub-2',
        publicationTitle: 'Second Blog',
        publicationUrl: 'https://second.dev',
        publicationHost: 'second.dev',
      }],
    );
    render(<HashnodeAccountsSection />);
    openDialogAndFill();
    fireEvent.click(screen.getByTestId('hashnode-load-publications-button'));
    expect(await screen.findByTestId('hashnode-multiple-publications')).toBeInTheDocument();
    expect(screen.getByTestId('hashnode-connect-button')).toBeDisabled();
    await user.click(screen.getByRole('combobox', { name: 'accounts.hashnodePublicationsLabel' }));
    await user.click(await screen.findByRole('option', { name: 'Second Blog, second.dev' }));
    expect(screen.getByTestId('hashnode-connect-button')).toBeEnabled();
    fireEvent.click(screen.getByTestId('hashnode-connect-button'));
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(JSON.parse(String(((fetchMock.mock.calls[1]?.[1] as RequestInit | undefined) ?? {}).body))).toEqual({
      pat: PAT,
      publication: 'pub-2',
    });
  });

  it('shows the Pro explanation and blocks connecting when there are no publications', async () => {
    stubFetch([200, { success: true, publications: [] }]);
    render(<HashnodeAccountsSection />);
    openDialogAndFill();
    fireEvent.click(screen.getByTestId('hashnode-load-publications-button'));
    expect(await screen.findByTestId('hashnode-no-publications')).toHaveTextContent('accounts.hashnodeNoPublications');
    expect(screen.getByTestId('hashnode-connect-button')).toBeDisabled();
  });

  it('falls back to a manual publication ID or host', async () => {
    const fetchMock = stubFetch([200, {
      success: true,
      accountId: 'row-1',
      publicationId: PUBLICATION_ID,
      publicationTitle: 'Alice Writes',
      publicationUrl: 'https://blog.alice.dev',
      publicationHost: 'blog.alice.dev',
    }]);
    render(<HashnodeAccountsSection />);
    openDialogAndFill();
    fireEvent.click(screen.getByTestId('hashnode-manual-toggle'));
    expect(screen.getByTestId('hashnode-manual-publication-input')).toBeInTheDocument();
    expect(screen.getByTestId('hashnode-connect-button')).toBeDisabled();
    fireEvent.change(screen.getByTestId('hashnode-manual-publication-input'), {
      target: { value: `  ${PUBLICATION_ID}  ` },
    });
    expect(screen.getByTestId('hashnode-connect-button')).toBeEnabled();
    fireEvent.click(screen.getByTestId('hashnode-connect-button'));
    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(requestBodyAt(fetchMock, 0)).toEqual({
      pat: PAT,
      publication: PUBLICATION_ID,
    });
  });

  it.each([
    ['HASHNODE_TOKEN_REJECTED', 'accounts.hashnodeErrorToken', true],
    ['HASHNODE_PLAN_REQUIRED', 'accounts.hashnodeErrorPlan', false],
    ['HASHNODE_PUBLICATION_PERMISSION_DENIED', 'accounts.hashnodeErrorPermission', false],
    ['HASHNODE_PUBLICATION_NOT_FOUND', 'accounts.hashnodeErrorNotFound', false],
    ['HASHNODE_RATE_LIMITED', 'accounts.hashnodeErrorRateLimit', false],
    ['SOMETHING_ELSE', 'accounts.hashnodeErrorFailed', false],
  ])('maps connect error %s to %s', async (code, key, clearsToken) => {
    stubFetch([400, { success: false, code }]);
    render(<HashnodeAccountsSection />);
    openDialogAndFill();
    fireEvent.click(screen.getByTestId('hashnode-connect-button'));
    expect(await screen.findByTestId('hashnode-connect-error')).toHaveTextContent(key);
    expect(screen.getByTestId('hashnode-pat-input')).toHaveValue(clearsToken ? '' : PAT);
    expect(refetch).not.toHaveBeenCalled();
    if (code === 'HASHNODE_TOKEN_REJECTED') {
      expect(notifyIfSessionExpired).not.toHaveBeenCalled();
    } else {
      expect(notifyIfSessionExpired).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
    }
  });

  it('maps publication list errors and clears the token only on rejection', async () => {
    stubFetch([401, { success: false, code: 'HASHNODE_TOKEN_REJECTED' }]);
    render(<HashnodeAccountsSection />);
    openDialogAndFill();
    fireEvent.click(screen.getByTestId('hashnode-load-publications-button'));
    expect(await screen.findByTestId('hashnode-connect-error')).toHaveTextContent('accounts.hashnodeErrorToken');
    expect(screen.getByTestId('hashnode-pat-input')).toHaveValue('');
    expect(notifyIfSessionExpired).not.toHaveBeenCalled();
  });

  it('shows the generic error for a malformed response or a thrown request', async () => {
    stubFetch([200, { success: true, publications: [{ id: 1 }] }]);
    render(<HashnodeAccountsSection />);
    openDialogAndFill();
    fireEvent.click(screen.getByTestId('hashnode-load-publications-button'));
    expect(await screen.findByTestId('hashnode-connect-error')).toHaveTextContent('accounts.hashnodeErrorFailed');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    fireEvent.click(screen.getByTestId('hashnode-connect-button'));
    expect(await screen.findByTestId('hashnode-connect-error')).toHaveTextContent('accounts.hashnodeErrorFailed');
  });

  it('shows the generic error for a non-JSON connect failure and reports a dead session', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => { throw new Error('html'); } })));
    render(<HashnodeAccountsSection />);
    openDialogAndFill();
    fireEvent.click(screen.getByTestId('hashnode-connect-button'));
    expect(await screen.findByTestId('hashnode-connect-error')).toHaveTextContent('accounts.hashnodeErrorFailed');
    expect(notifyIfSessionExpired).toHaveBeenCalledWith(expect.objectContaining({ status: 401 }));
  });

  it('lists publications and reconnects with the stored publication prefilled', () => {
    accounts([
      {
        provider: 'hashnode',
        recordId: 'r1',
        providerAccountId: PUBLICATION_ID,
        accountName: 'Alice Writes',
        publicationUrl: 'https://blog.alice.dev',
        publicationHost: 'blog.alice.dev',
        connectedAt: 0,
        lastUsed: 0,
      },
      {
        provider: 'hashnode',
        recordId: 'r2',
        providerAccountId: 'pub-2',
        accountName: 'Second Blog',
        publicationUrl: 'https://second.dev',
        publicationHost: 'second.dev',
        connectedAt: 0,
        lastUsed: 0,
        status: 'error',
      },
    ]);
    render(<HashnodeAccountsSection />);
    expect(screen.getByText('Alice Writes')).toBeInTheDocument();
    expect(screen.getByText('Second Blog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /reconnect/i }));
    expect(screen.getByTestId('hashnode-manual-publication-input')).toHaveValue('pub-2');
  });

  it('ignores publications that land after the PAT was edited', async () => {
    let resolveFirst!: (response: unknown) => void;
    const firstResponse = new Promise((resolve) => {
      resolveFirst = resolve;
    });
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() => firstResponse)
      .mockImplementationOnce(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ success: true, publications: MULTIPLE }),
      }));
    vi.stubGlobal('fetch', fetchMock);
    render(<HashnodeAccountsSection />);
    openDialogAndFill('pat-a');
    fireEvent.click(screen.getByTestId('hashnode-load-publications-button'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestBodyAt(fetchMock, 0)).toEqual({ pat: 'pat-a' });

    fireEvent.change(screen.getByTestId('hashnode-pat-input'), { target: { value: 'pat-b' } });
    expect(screen.getByTestId('hashnode-load-publications-button')).toBeEnabled();
    resolveFirst({
      ok: true,
      status: 200,
      json: async () => ({ success: true, publications: SINGLE }),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId('hashnode-publication-select')).not.toBeInTheDocument();
    expect(screen.queryByTestId('hashnode-connect-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('hashnode-load-publications-button')).toBeEnabled();

    fireEvent.click(screen.getByTestId('hashnode-load-publications-button'));
    await waitFor(() => expect(screen.getByTestId('hashnode-publication-select')).toBeInTheDocument());
    expect(requestBodyAt(fetchMock, 1)).toEqual({ pat: 'pat-b' });
    expect(screen.getByTestId('hashnode-multiple-publications')).toBeInTheDocument();
  });

  it('disconnects a publication after confirmation', async () => {
    const mutateAsync = vi.fn().mockResolvedValue({ success: true });
    vi.mocked(useDisconnectAccountMutation).mockReturnValue({ mutateAsync, isPending: false } as never);
    accounts([
      {
        provider: 'hashnode',
        recordId: 'r1',
        providerAccountId: PUBLICATION_ID,
        accountName: 'Alice Writes',
        publicationUrl: 'https://blog.alice.dev',
        publicationHost: 'blog.alice.dev',
        connectedAt: 0,
        lastUsed: 0,
      },
    ]);
    render(<HashnodeAccountsSection />);
    fireEvent.click(screen.getByTestId('hashnode-disconnect-button'));
    expect(await screen.findByTestId('confirm-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('confirm-dialog-confirm'));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ providerAccountId: PUBLICATION_ID }));
    await waitFor(() => expect(screen.queryByTestId('confirm-dialog')).toBeNull());
  });
});
