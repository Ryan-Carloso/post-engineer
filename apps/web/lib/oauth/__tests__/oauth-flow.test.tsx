import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';

vi.mock('@/lib/session-expiry', () => ({ notifyIfSessionExpired: vi.fn() }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/client-analytics', () => ({ trackClientEvent: vi.fn() }));
vi.mock('../popup', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../popup')>();
  return { ...actual, openOAuthPopup: vi.fn(() => null), waitForOAuthPopup: vi.fn() };
});

import { useOAuthFlow } from '../oauth-flow';
import { notifyIfSessionExpired } from '@/lib/session-expiry';
import { trackClientEvent } from '@/lib/client-analytics';
import { OAuthError, openOAuthPopup, waitForOAuthPopup } from '../popup';

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }): ReactNode {
  return QueryClientProvider({ client: queryClient, children }) as ReactNode;
}

const CONFIG = {
  provider: 'youtube',
  startUrl: '/api/google-oauth/start',
  popupTitle: 'YouTube',
  successType: 'youtube-oauth-success',
  errorType: 'youtube-oauth-error',
  queryKey: ['social-accounts'] as const,
} as const;

function stubStart(status: number, body: unknown): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body })),
  );
}

function stubPopupSuccess(): void {
  stubStart(200, {
    success: true,
    auth_url: 'https://accounts.google.com/o/oauth2/auth?state=state-a',
  });
  vi.mocked(openOAuthPopup).mockReturnValue({ closed: false } as Window);
}

beforeEach(() => {
  queryClient = new QueryClient();
  vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue(undefined);
  vi.mocked(notifyIfSessionExpired).mockClear();
  vi.mocked(trackClientEvent).mockClear();
  vi.mocked(openOAuthPopup).mockReset();
  vi.mocked(openOAuthPopup).mockReturnValue(null);
  vi.mocked(waitForOAuthPopup).mockReset();
  vi.mocked(waitForOAuthPopup).mockResolvedValue({ type: 'oauth:success' });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useOAuthFlow start step', () => {
  it('joins the session-expiry redirect when the start route answers 401', async () => {
    stubStart(401, { success: false, error: 'Unauthorized' });
    const { result } = renderHook(() => useOAuthFlow(CONFIG), { wrapper });
    await act(async () => {
      await result.current.startOAuth();
    });
    expect(notifyIfSessionExpired).toHaveBeenCalledTimes(1);
    expect(vi.mocked(notifyIfSessionExpired).mock.calls[0][0].status).toBe(401);
    expect(result.current.error).not.toBeNull();
    expect(trackClientEvent).toHaveBeenCalledWith('oauth_connect_failed', {
      provider: 'youtube',
      code: 'start-failed',
      detail: 'Unauthorized',
    });
    expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
  });

  it('does not notify when the start route succeeds', async () => {
    stubStart(200, { success: true, auth_url: 'https://accounts.google.com/o/oauth2/auth' });
    const { result } = renderHook(() => useOAuthFlow(CONFIG), { wrapper });
    await act(async () => {
      await result.current.startOAuth();
    });
    expect(notifyIfSessionExpired).not.toHaveBeenCalled();
    expect(trackClientEvent).toHaveBeenCalledWith('oauth_connect_failed', {
      provider: 'youtube',
      code: 'popup-blocked',
      detail: undefined,
    });
  });
});

describe('useOAuthFlow popup outcome', () => {
  it('refreshes accounts and sends no failure event on success', async () => {
    stubPopupSuccess();
    const { result } = renderHook(() => useOAuthFlow(CONFIG), { wrapper });
    await act(async () => {
      await result.current.startOAuth();
    });
    expect(result.current.error).toBeNull();
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['social-accounts'] });
    expect(trackClientEvent).not.toHaveBeenCalled();
  });

  it('refreshes accounts and reports diagnostics when the popup closed without a result', async () => {
    stubPopupSuccess();
    const diagnostics = {
      elapsed_ms: 17250,
      flow_id_present: true,
      mirror_present: false,
      mirror_flow_match: false,
      mirror_fresh: false,
      mirror_payload_type: null,
    };
    vi.mocked(waitForOAuthPopup).mockRejectedValue(
      new OAuthError('popup-closed', undefined, diagnostics),
    );
    const { result } = renderHook(() => useOAuthFlow(CONFIG), { wrapper });
    await act(async () => {
      await result.current.startOAuth();
    });
    expect(result.current.error).toBe('oauth.popupClosed');
    expect(queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['social-accounts'] });
    expect(trackClientEvent).toHaveBeenCalledWith('oauth_connect_failed', {
      provider: 'youtube',
      code: 'popup-closed',
      detail: undefined,
      ...diagnostics,
    });
  });

  it('reports the callback failure without refreshing accounts on oauth-failed', async () => {
    stubPopupSuccess();
    const diagnostics = {
      elapsed_ms: 9000,
      flow_id_present: true,
      mirror_present: true,
      mirror_flow_match: true,
      mirror_fresh: true,
      mirror_payload_type: 'youtube-oauth-error',
    };
    vi.mocked(waitForOAuthPopup).mockRejectedValue(
      new OAuthError('oauth-failed', 'No YouTube channel was found', diagnostics),
    );
    const { result } = renderHook(() => useOAuthFlow(CONFIG), { wrapper });
    await act(async () => {
      await result.current.startOAuth();
    });
    expect(result.current.error).toBe('No YouTube channel was found');
    expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
    expect(trackClientEvent).toHaveBeenCalledWith('oauth_connect_failed', {
      provider: 'youtube',
      code: 'oauth-failed',
      detail: 'No YouTube channel was found',
      ...diagnostics,
    });
  });

  it('caps the reported detail and reports unknown errors without refreshing', async () => {
    stubPopupSuccess();
    vi.mocked(waitForOAuthPopup).mockRejectedValue(new Error('x'.repeat(300)));
    const { result } = renderHook(() => useOAuthFlow(CONFIG), { wrapper });
    await act(async () => {
      await result.current.startOAuth();
    });
    expect(result.current.error).toBe('oauth.failed');
    expect(queryClient.invalidateQueries).not.toHaveBeenCalled();
    expect(trackClientEvent).toHaveBeenCalledWith('oauth_connect_failed', {
      provider: 'youtube',
      code: 'unknown',
      detail: 'x'.repeat(200),
    });
  });
});
