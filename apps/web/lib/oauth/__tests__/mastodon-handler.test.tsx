import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReactNode } from 'react';

const mockRefresh = vi.fn();
const mockSetQueriesData = vi.fn();
const mockOpenOAuthPopup = vi.fn();
const mockWaitForOAuthPopup = vi.fn();
const mockToOAuthErrorMessage = vi.fn((..._args: unknown[]) => 'generic');
const mockNotifyIfSessionExpired = vi.fn();

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    invalidateQueries: mockRefresh,
    setQueriesData: mockSetQueriesData,
  }),
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: vi.fn((key: string) => key) }),
}));

vi.mock('@/lib/session-expiry', () => ({
  notifyIfSessionExpired: (...args: unknown[]) => mockNotifyIfSessionExpired(...args),
}));

vi.mock('@/lib/oauth/popup', () => ({
  OAuthError: class OAuthError extends Error {
    readonly code: string;
    readonly detail?: string;
    readonly providerCode?: string;
    constructor(code: string, detail?: string, providerCode?: string) {
      super(code);
      this.name = 'OAuthError';
      this.code = code;
      this.detail = detail;
      this.providerCode = providerCode;
    }
  },
  openOAuthPopup: (...args: unknown[]) => mockOpenOAuthPopup(...args),
  waitForOAuthPopup: (...args: unknown[]) => mockWaitForOAuthPopup(...args),
  oauthPopupFlowIdFromUrl: async () => 'flow-1',
  toOAuthErrorMessage: (...args: unknown[]) => mockToOAuthErrorMessage(...args),
}));

import { useMastodonOAuth } from '@/lib/oauth/mastodon-handler';

function jsonResponse(data: unknown, init: { ok?: boolean; status?: number } = {}): Response {
  return {
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: async () => data,
  } as unknown as Response;
}

const ACCOUNT = {
  provider: 'mastodon',
  recordId: 'r1',
  providerAccountId: 'mastodon.social:1',
  accountName: '@ana@mastodon.social',
  instance: 'mastodon.social',
  acct: 'ana@mastodon.social',
  displayName: 'Ana',
  avatar: 'https://mastodon.social/avatar.png',
  connectedAt: 100,
  lastUsed: 100,
};

describe('useMastodonOAuth', () => {
  const wrapper = ({ children }: { children: ReactNode }) => children;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRefresh.mockResolvedValue(undefined);
    mockOpenOAuthPopup.mockReturnValue({ closed: false });
    mockWaitForOAuthPopup.mockResolvedValue({ type: 'mastodon-oauth-success' });
  });

  it('posts the instance to the Mastodon route, opens the popup and refreshes accounts', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ success: true, auth_url: 'https://mastodon.social/oauth/authorize?state=abc' }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useMastodonOAuth(), { wrapper });
    let connected: boolean | undefined;
    await act(async () => {
      connected = await result.current.startOAuth('mastodon.social');
    });

    expect(connected).toBe(true);
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/mastodon-connect/start');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instance: 'mastodon.social' }),
    });
    expect(mockOpenOAuthPopup).toHaveBeenCalledWith(
      'https://mastodon.social/oauth/authorize?state=abc',
      'Mastodon OAuth',
    );
    expect(mockWaitForOAuthPopup).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        successType: 'mastodon-oauth-success',
        errorType: 'mastodon-oauth-error',
        flowId: 'flow-1',
      }),
    );
    expect(mockRefresh).toHaveBeenCalledWith({ queryKey: ['social-accounts'] });
    expect(result.current.error).toBeNull();
    expect(result.current.isLoading).toBe(false);
    vi.unstubAllGlobals();
  });

  it('optimistically inserts the returned account and replaces an existing one for the same account id', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({ success: true, auth_url: 'https://mastodon.social/oauth/authorize?state=abc' }),
      ),
    );
    mockWaitForOAuthPopup.mockResolvedValue({ type: 'mastodon-oauth-success', account: ACCOUNT });
    const stale = { ...ACCOUNT, displayName: 'Old' };
    let updater: ((current: unknown) => unknown) | undefined;
    mockSetQueriesData.mockImplementation((options: { queryKey: unknown[] }, fn: (current: unknown) => unknown) => {
      updater = fn;
      return options;
    });

    const { result } = renderHook(() => useMastodonOAuth(), { wrapper });
    await act(async () => {
      await result.current.startOAuth('mastodon.social');
    });

    expect(mockSetQueriesData).toHaveBeenCalledWith(
      { queryKey: ['social-accounts'] },
      expect.any(Function),
    );
    const updated = updater?.({
      authenticated: true,
      accounts: [stale, { ...ACCOUNT, recordId: 'other', providerAccountId: 'other.example:2' }],
    });
    expect(updated).toEqual({
      authenticated: true,
      accounts: [
        expect.objectContaining({ providerAccountId: 'other.example:2' }),
        expect.objectContaining({ providerAccountId: 'mastodon.social:1', displayName: 'Ana' }),
      ],
    });
    expect(mockRefresh).toHaveBeenCalledWith({ queryKey: ['social-accounts'] });
    vi.unstubAllGlobals();
  });

  it('maps a start-route failure code to its localized message and never opens a popup', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ success: false, code: 'MASTODON_REGISTRATION_DISABLED' }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useMastodonOAuth(), { wrapper });
    let connected: boolean | undefined;
    await act(async () => {
      connected = await result.current.startOAuth('mastodon.social');
    });

    expect(connected).toBe(false);
    expect(result.current.error).toBe('accounts.mastodonRegistrationDisabled');
    expect(mockOpenOAuthPopup).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it.each([
    ['MASTODON_HOST_BLOCKED', 'accounts.mastodonHostBlocked'],
    ['MASTODON_INSTANCE_REJECTED', 'accounts.mastodonInstanceRejected'],
    ['MASTODON_OAUTH_FAILED', 'accounts.mastodonOAuthFailed'],
    ['MASTODON_UNREACHABLE', 'accounts.mastodonUnreachable'],
    ['MASTODON_RATE_LIMITED', 'accounts.mastodonRateLimited'],
    ['SOMETHING_ELSE', 'accounts.mastodonConnectError'],
  ])('maps %s to %s', async (code, key) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ success: false, code })));

    const { result } = renderHook(() => useMastodonOAuth(), { wrapper });
    await act(async () => {
      await result.current.startOAuth('mastodon.social');
    });

    expect(result.current.error).toBe(key);
    vi.unstubAllGlobals();
  });

  it('prefers the provider code carried by the popup error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ success: true, auth_url: 'https://mastodon.social/oauth/authorize' })),
    );
    const { OAuthError } = await import('@/lib/oauth/popup');
    mockWaitForOAuthPopup.mockRejectedValue(new OAuthError('oauth-failed', 'remote detail', 'MASTODON_OAUTH_FAILED'));

    const { result } = renderHook(() => useMastodonOAuth(), { wrapper });
    await act(async () => {
      await result.current.startOAuth('mastodon.social');
    });

    expect(result.current.error).toBe('accounts.mastodonOAuthFailed');
    expect(mockRefresh).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('maps a start-failed error detail through the Mastodon codes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ success: true, auth_url: 'https://mastodon.social/oauth/authorize' })),
    );
    const { OAuthError } = await import('@/lib/oauth/popup');
    mockWaitForOAuthPopup.mockRejectedValue(new OAuthError('start-failed', 'MASTODON_HOST_BLOCKED'));

    const { result } = renderHook(() => useMastodonOAuth(), { wrapper });
    await act(async () => {
      await result.current.startOAuth('mastodon.social');
    });

    expect(result.current.error).toBe('accounts.mastodonHostBlocked');
    vi.unstubAllGlobals();
  });

  it('reports a blocked popup and a closed popup through the shared OAuth messages', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ success: true, auth_url: 'https://mastodon.social/oauth/authorize' })),
    );
    const { OAuthError } = await import('@/lib/oauth/popup');
    mockOpenOAuthPopup.mockReturnValue(null);
    mockToOAuthErrorMessage.mockReturnValue('oauth.popupBlocked');

    const blocked = renderHook(() => useMastodonOAuth(), { wrapper });
    await act(async () => {
      await blocked.result.current.startOAuth('mastodon.social');
    });
    expect(mockToOAuthErrorMessage).toHaveBeenCalledWith(expect.objectContaining({ code: 'popup-blocked' }), expect.any(Function));
    expect(blocked.result.current.error).toBe('oauth.popupBlocked');

    mockOpenOAuthPopup.mockReturnValue({ closed: false });
    mockWaitForOAuthPopup.mockRejectedValue(new OAuthError('popup-closed'));
    mockToOAuthErrorMessage.mockReturnValue('oauth.popupClosed');
    const closed = renderHook(() => useMastodonOAuth(), { wrapper });
    await act(async () => {
      await closed.result.current.startOAuth('mastodon.social');
    });
    expect(closed.result.current.error).toBe('oauth.popupClosed');
    vi.unstubAllGlobals();
  });

  it('reports an expired session on a 401 and returns the generic error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ success: false }, { ok: false, status: 401 })),
    );

    const { result } = renderHook(() => useMastodonOAuth(), { wrapper });
    await act(async () => {
      await result.current.startOAuth('mastodon.social');
    });

    expect(mockNotifyIfSessionExpired).toHaveBeenCalled();
    expect(result.current.error).toBe('accounts.mastodonConnectError');
    vi.unstubAllGlobals();
  });

  it('treats an invalid start payload and a thrown fetch as a generic connect error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ success: true })));

    const invalid = renderHook(() => useMastodonOAuth(), { wrapper });
    let invalidResult: boolean | undefined;
    await act(async () => {
      invalidResult = await invalid.result.current.startOAuth('mastodon.social');
    });
    expect(invalidResult).toBe(false);
    expect(invalid.result.current.error).toBe('accounts.mastodonConnectError');
    expect(mockOpenOAuthPopup).not.toHaveBeenCalled();

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const thrown = renderHook(() => useMastodonOAuth(), { wrapper });
    await act(async () => {
      await thrown.result.current.startOAuth('mastodon.social');
    });
    expect(thrown.result.current.error).toBe('accounts.mastodonConnectError');
    expect(thrown.result.current.isLoading).toBe(false);
    vi.unstubAllGlobals();
  });
});
