import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/session-expiry', () => ({ notifyIfSessionExpired: vi.fn() }));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'en', setLocale: vi.fn() }),
}));

import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { useWordpressConnect } from '@/lib/use-wordpress-connect';

const fetchMock = vi.fn<(input: string, init: RequestInit) => Promise<Response>>();

const EXISTING = {
  provider: 'youtube',
  recordId: 'yt-row',
  providerAccountId: 'UC-1',
};

interface AccountsPayload {
  authenticated: boolean;
  accounts: Array<Record<string, unknown>>;
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData<AccountsPayload>(['social-accounts'], {
    authenticated: true,
    accounts: [EXISTING],
  });
  const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
  const onConnected = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useWordpressConnect(onConnected), { wrapper });
  act(() => hook.result.current.show());
  return { client, invalidateSpy, onConnected, hook };
}

function fill(
  hook: ReturnType<typeof setup>['hook'],
  fields: { siteUrl: string; username: string; applicationPassword: string },
): void {
  act(() => hook.result.current.dialogProps.onSiteUrlChange(fields.siteUrl));
  act(() => hook.result.current.dialogProps.onUsernameChange(fields.username));
  act(() => hook.result.current.dialogProps.onPasswordChange(fields.applicationPassword));
}

function accounts(client: QueryClient): Array<Record<string, unknown>> {
  return client.getQueryData<AccountsPayload>(['social-accounts'])?.accounts ?? [];
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useWordpressConnect', () => {
  it('does not post while a field is missing or blank', async () => {
    const { hook } = setup();
    fill(hook, { siteUrl: 'https://example.com', username: 'alice', applicationPassword: '   ' });
    await act(async () => hook.result.current.dialogProps.onSubmit());
    expect(fetchMock).not.toHaveBeenCalled();
    expect(hook.result.current.dialogProps.error).toBe('accounts.wordpressConnectError');
  });

  it('optimistically appends the account, posts trimmed fields, reconciles the row and invalidates the cache', async () => {
    const { client, invalidateSpy, onConnected, hook } = setup();
    let resolveFetch: (response: Response) => void = (response: Response) => {
      void response;
    };
    fetchMock.mockReturnValue(new Promise((resolve) => {
      resolveFetch = resolve;
    }));
    fill(hook, { siteUrl: '  https://example.com  ', username: ' alice ', applicationPassword: 'abcd efgh' });
    act(() => hook.result.current.dialogProps.onSubmit());

    const optimistic = accounts(client);
    expect(optimistic).toHaveLength(2);
    expect(optimistic[1]).toMatchObject({
      provider: 'wordpress',
      siteUrl: 'https://example.com',
      username: 'alice',
      status: 'ok',
    });
    expect(String(optimistic[1]?.recordId)).toMatch(/^optimistic-wordpress-/);
    expect(hook.result.current.dialogProps.pending).toBe(true);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/wordpress-connect');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      siteUrl: 'https://example.com',
      username: 'alice',
      applicationPassword: 'abcd efgh',
    });

    await act(async () => {
      resolveFetch(new Response(JSON.stringify({
        success: true,
        accountId: 'row-1',
        providerAccountId: 'https://example.com:7',
        siteUrl: 'https://example.com',
        home: 'https://example.com',
        siteName: 'My Blog',
        username: 'alice',
        avatar: 'https://example.com/a.png',
      }), { status: 200 }));
    });

    const reconciled = accounts(client);
    expect(reconciled).toHaveLength(2);
    expect(reconciled[0]).toEqual(EXISTING);
    expect(reconciled[1]).toMatchObject({
      provider: 'wordpress',
      recordId: 'row-1',
      providerAccountId: 'https://example.com:7',
      siteUrl: 'https://example.com',
      home: 'https://example.com',
      siteName: 'My Blog',
      username: 'alice',
      avatar: 'https://example.com/a.png',
      status: 'ok',
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['social-accounts'] });
    expect(onConnected).toHaveBeenCalledOnce();
    expect(hook.result.current.open).toBe(false);
    expect(hook.result.current.dialogProps.siteUrl).toBe('');
    expect(hook.result.current.dialogProps.username).toBe('');
    expect(hook.result.current.dialogProps.applicationPassword).toBe('');
    expect(hook.result.current.dialogProps.error).toBeNull();
  });

  it('replaces an optimistic row matching the same provider account after success', async () => {
    const { client, hook } = setup();
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      success: true,
      accountId: 'row-2',
      providerAccountId: 'https://example.com:7',
      siteUrl: 'https://example.com',
      home: 'https://example.com',
      siteName: null,
      username: 'alice',
    }), { status: 200 }));
    fill(hook, { siteUrl: 'https://example.com', username: 'alice', applicationPassword: 'abcd' });
    await act(async () => hook.result.current.dialogProps.onSubmit());
    const wordpressRows = accounts(client).filter((account) => account.provider === 'wordpress');
    expect(wordpressRows).toHaveLength(1);
    expect(wordpressRows[0]).toMatchObject({ recordId: 'row-2', siteName: null });
    expect(wordpressRows[0]).not.toHaveProperty('avatar');
  });

  it('rolls back the optimistic row, maps the API error code and clears only the password', async () => {
    const { client, onConnected, hook } = setup();
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      success: false,
      code: 'WORDPRESS_CREDENTIAL_REJECTED',
      error: 'rejected',
    }), { status: 422 }));
    fill(hook, { siteUrl: 'https://example.com', username: 'alice', applicationPassword: 'wrong' });
    await act(async () => hook.result.current.dialogProps.onSubmit());

    expect(accounts(client)).toEqual([EXISTING]);
    expect(notifyIfSessionExpired).toHaveBeenCalledWith(expect.any(Response));
    expect(hook.result.current.dialogProps.error).toBe('accounts.wordpressCredentialRejectedError');
    expect(hook.result.current.dialogProps.applicationPassword).toBe('');
    expect(hook.result.current.dialogProps.siteUrl).toBe('https://example.com');
    expect(hook.result.current.dialogProps.username).toBe('alice');
    expect(hook.result.current.dialogProps.pending).toBe(false);
    expect(hook.result.current.open).toBe(true);
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('falls back to the generic error for an unknown API code or a thrown request and rolls back', async () => {
    const { client, hook } = setup();
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 500 }));
    fill(hook, { siteUrl: 'https://example.com', username: 'alice', applicationPassword: 'pass' });
    await act(async () => hook.result.current.dialogProps.onSubmit());
    expect(hook.result.current.dialogProps.error).toBe('accounts.wordpressConnectError');
    expect(accounts(client)).toEqual([EXISTING]);

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    act(() => hook.result.current.dialogProps.onPasswordChange('pass'));
    await act(async () => hook.result.current.dialogProps.onSubmit());
    expect(hook.result.current.dialogProps.error).toBe('accounts.wordpressConnectError');
    expect(hook.result.current.dialogProps.applicationPassword).toBe('');
    expect(accounts(client)).toEqual([EXISTING]);
  });

  it('rolls back and invalidates when the server returns a malformed success body', async () => {
    const { client, invalidateSpy, hook } = setup();
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true, accountId: 'row-1' }), { status: 200 }));
    fill(hook, { siteUrl: 'https://example.com', username: 'alice', applicationPassword: 'pass' });
    await act(async () => hook.result.current.dialogProps.onSubmit());

    expect(accounts(client)).toEqual([EXISTING]);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['social-accounts'] });
    expect(hook.result.current.dialogProps.error).toBe('accounts.wordpressConnectError');
    expect(hook.result.current.dialogProps.applicationPassword).toBe('');
  });

  it('never carries a typed password into a reopened dialog for another site', () => {
    const { hook } = setup();
    fill(hook, { siteUrl: 'https://a.example.com', username: 'alice', applicationPassword: 'site-a-secret' });
    act(() => hook.result.current.dialogProps.onClose());
    expect(hook.result.current.dialogProps.applicationPassword).toBe('');
    act(() => hook.result.current.show({ siteUrl: 'https://b.example.com', username: 'bob' }));
    expect(hook.result.current.dialogProps.siteUrl).toBe('https://b.example.com');
    expect(hook.result.current.dialogProps.username).toBe('bob');
    expect(hook.result.current.dialogProps.applicationPassword).toBe('');
    fill(hook, { siteUrl: 'https://b.example.com', username: 'bob', applicationPassword: 'site-b-secret' });
    act(() => hook.result.current.show());
    expect(hook.result.current.dialogProps.siteUrl).toBe('');
    expect(hook.result.current.dialogProps.username).toBe('');
    expect(hook.result.current.dialogProps.applicationPassword).toBe('');
  });

  it('opens prefilled with a site and username and closes on demand', () => {
    const { hook } = setup();
    act(() => hook.result.current.show({ siteUrl: 'https://example.com', username: 'alice' }));
    expect(hook.result.current.open).toBe(true);
    expect(hook.result.current.dialogProps.siteUrl).toBe('https://example.com');
    expect(hook.result.current.dialogProps.username).toBe('alice');
    act(() => hook.result.current.dialogProps.onClose());
    expect(hook.result.current.open).toBe(false);
  });
});
