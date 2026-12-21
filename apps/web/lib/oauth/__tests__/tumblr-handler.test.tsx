import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';

const h = vi.hoisted(() => ({
  openOAuthPopup: vi.fn(),
  waitForOAuthPopup: vi.fn(),
  payload: undefined as Record<string, unknown> | undefined,
  waitFailure: undefined as Error | undefined,
}));

vi.mock('@/lib/session-expiry', () => ({ notifyIfSessionExpired: vi.fn() }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/oauth/popup', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/oauth/popup')>();
  return {
    ...actual,
    openOAuthPopup: h.openOAuthPopup,
    waitForOAuthPopup: h.waitForOAuthPopup,
    oauthPopupFlowIdFromUrl: async () => 'flow-1',
    toOAuthErrorMessage: () => 'oauth error message',
  };
});

import { useTumblrOAuth } from '@/lib/oauth/tumblr-handler';

const YOUTUBE = {
  provider: 'youtube',
  recordId: 'row-yt',
  providerAccountId: 'UC1',
  accountName: 'My Channel',
  connectedAt: 1,
  lastUsed: 2,
};

const TUMBLR = {
  provider: 'tumblr',
  recordId: 'row-1',
  providerAccountId: 'uuid-1',
  accountName: 'Alpha Blog',
  blogIdentifier: 'uuid-1',
  blogName: 'alpha',
  blogTitle: 'Alpha Blog',
  profilePictureUrl: 'https://64.media.tumblr.com/avatar.jpg',
  connectedAt: 111,
  lastUsed: 222,
};

function makeClient(initial?: { authenticated: boolean; accounts: unknown[] }): QueryClient {
  const client = new QueryClient();
  if (initial !== undefined) client.setQueryData(['social-accounts'], initial);
  return client;
}

function wrapperFor(client: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }): ReactNode {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.payload = undefined;
  h.waitFailure = undefined;
  h.openOAuthPopup.mockReturnValue({
    closed: false,
    close: vi.fn(),
    postMessage: vi.fn(),
  });
  h.waitForOAuthPopup.mockImplementation(
    async (_popup: unknown, options: { onSuccess?: (payload: Record<string, unknown>) => void }) => {
      if (h.waitFailure !== undefined) throw h.waitFailure;
      if (h.payload !== undefined) options.onSuccess?.(h.payload);
    },
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        auth_url: 'https://www.tumblr.com/oauth2/authorize?state=state-1',
      }),
    })),
  );
});

describe('useTumblrOAuth', () => {
  it('updates the accounts cache before invalidating and appends a new Tumblr blog', async () => {
    const client = makeClient({ authenticated: true, accounts: [YOUTUBE] });
    const setSpy = vi.spyOn(client, 'setQueryData');
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    h.payload = { type: 'tumblr-oauth-success', account: TUMBLR };

    const { result } = renderHook(() => useTumblrOAuth(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.startOAuth();
    });

    expect(fetch).toHaveBeenCalledWith('/api/tumblr-connect/start');
    expect(h.openOAuthPopup).toHaveBeenCalledWith(
      'https://www.tumblr.com/oauth2/authorize?state=state-1',
      'Tumblr OAuth',
    );
    expect(h.waitForOAuthPopup).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        successType: 'tumblr-oauth-success',
        errorType: 'tumblr-oauth-error',
        flowId: 'flow-1',
      }),
    );
    expect(setSpy).toHaveBeenCalledWith(['social-accounts'], expect.any(Function));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['social-accounts'] });
    expect(setSpy.mock.invocationCallOrder[0]).toBeLessThan(
      invalidateSpy.mock.invocationCallOrder[0],
    );
    expect(client.getQueryData(['social-accounts'])).toEqual({
      authenticated: true,
      accounts: [YOUTUBE, TUMBLR],
    });
    expect(result.current.error).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  it('replaces an existing Tumblr blog with the same provider account id in place', async () => {
    const oldTumblr = {
      ...TUMBLR,
      recordId: 'old-row',
      accountName: 'Old title',
      blogTitle: 'Old title',
    };
    const client = makeClient({
      authenticated: true,
      accounts: [YOUTUBE, oldTumblr],
    });
    h.payload = { type: 'tumblr-oauth-success', account: TUMBLR };

    const { result } = renderHook(() => useTumblrOAuth(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.startOAuth();
    });

    expect(client.getQueryData(['social-accounts'])).toEqual({
      authenticated: true,
      accounts: [YOUTUBE, TUMBLR],
    });
  });

  it('ignores success payloads that are not valid Tumblr accounts', async () => {
    const initial = { authenticated: true, accounts: [YOUTUBE] };
    const client = makeClient(initial);
    const setSpy = vi.spyOn(client, 'setQueryData');
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);

    const invalidPayloads: Array<Record<string, unknown>> = [
      { type: 'tumblr-oauth-success' },
      { type: 'tumblr-oauth-success', account: null },
      { type: 'tumblr-oauth-success', account: { ...TUMBLR, provider: 'kick' } },
      { type: 'tumblr-oauth-success', account: { ...TUMBLR, recordId: undefined } },
      { type: 'tumblr-oauth-success', account: { ...TUMBLR, providerAccountId: 42 } },
      { type: 'tumblr-oauth-success', account: { ...TUMBLR, blogIdentifier: undefined } },
      { type: 'tumblr-oauth-success', account: { ...TUMBLR, blogName: 42 } },
    ];
    for (const payload of invalidPayloads) {
      h.payload = payload;
      const { result, unmount } = renderHook(() => useTumblrOAuth(), {
        wrapper: wrapperFor(client),
      });
      await act(async () => {
        await result.current.startOAuth();
      });
      expect(setSpy).not.toHaveBeenCalled();
      expect(client.getQueryData(['social-accounts'])).toEqual(initial);
      unmount();
    }
    expect(invalidateSpy).toHaveBeenCalledTimes(invalidPayloads.length);
  });

  it('defaults optional fields and keeps the cache untouched when there is no cached payload', async () => {
    const client = makeClient();
    const setSpy = vi.spyOn(client, 'setQueryData');
    h.payload = {
      type: 'tumblr-oauth-success',
      account: {
        provider: 'tumblr',
        recordId: 'row-2',
        providerAccountId: 'beta',
        blogIdentifier: 'beta',
        blogName: 'beta',
      },
    };

    const { result } = renderHook(() => useTumblrOAuth(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.startOAuth();
    });

    expect(setSpy).toHaveBeenCalled();
    expect(client.getQueryData(['social-accounts'])).toBeUndefined();

    const cached = { authenticated: true, accounts: [] as unknown[] };
    client.setQueryData(['social-accounts'], cached);
    h.payload = {
      type: 'tumblr-oauth-success',
      account: {
        provider: 'tumblr',
        recordId: 'row-2',
        providerAccountId: 'beta',
        blogIdentifier: 'beta',
        blogName: 'beta',
      },
    };
    const { result: second } = renderHook(() => useTumblrOAuth(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await second.current.startOAuth();
    });
    const data = client.getQueryData(['social-accounts']) as { accounts: Array<Record<string, unknown>> };
    expect(data.accounts).toHaveLength(1);
    expect(data.accounts[0]).toEqual({
      provider: 'tumblr',
      recordId: 'row-2',
      providerAccountId: 'beta',
      accountName: null,
      blogIdentifier: 'beta',
      blogName: 'beta',
      blogTitle: null,
      connectedAt: expect.any(Number),
      lastUsed: expect.any(Number),
    });
    expect(data.accounts[0]).not.toHaveProperty('profilePictureUrl');
    expect(result.current.error).toBeNull();
  });

  it('leaves the cache untouched and skips invalidation when the popup reports an error', async () => {
    const initial = { authenticated: true, accounts: [YOUTUBE] };
    const client = makeClient(initial);
    const setSpy = vi.spyOn(client, 'setQueryData');
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    h.waitFailure = new Error('access denied');

    const { result } = renderHook(() => useTumblrOAuth(), { wrapper: wrapperFor(client) });
    await act(async () => {
      await result.current.startOAuth();
    });

    expect(setSpy).not.toHaveBeenCalled();
    expect(invalidateSpy).not.toHaveBeenCalled();
    expect(client.getQueryData(['social-accounts'])).toEqual(initial);
    expect(result.current.error).toBe('oauth error message');
    expect(result.current.isLoading).toBe(false);
  });
});
