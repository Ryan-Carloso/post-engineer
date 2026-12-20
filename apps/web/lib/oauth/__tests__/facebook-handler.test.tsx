import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReactNode } from 'react';

const mockRefresh = vi.fn();
const mockOpenOAuthPopup = vi.fn();
const mockWaitForOAuthPopup = vi.fn();
const mockToOAuthErrorMessage = vi.fn((..._args: unknown[]) => 'msg');

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mockRefresh }),
}));

vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({ t: vi.fn((key: string) => key) }),
}));

vi.mock('@/lib/client-analytics', () => ({ trackClientEvent: vi.fn() }));

vi.mock('@/lib/oauth/popup', () => ({
  OAuthError: class OAuthError extends Error {
    readonly code: string;
    readonly detail?: string;
    readonly diagnostics?: Record<string, unknown>;
    constructor(code: string, detail?: string, diagnostics?: Record<string, unknown>) {
      super(code);
      this.code = code;
      this.detail = detail;
      this.diagnostics = diagnostics;
    }
  },
  openOAuthPopup: (...args: unknown[]) => mockOpenOAuthPopup(...args),
  waitForOAuthPopup: (...args: unknown[]) => mockWaitForOAuthPopup(...args),
  oauthPopupFlowIdFromUrl: async () => 'flow-1',
  toOAuthErrorMessage: (...args: unknown[]) => mockToOAuthErrorMessage(...args),
}));

import { useFacebookOAuth } from '@/lib/oauth/facebook-handler';
import { trackClientEvent } from '@/lib/client-analytics';
import { OAuthError } from '@/lib/oauth/popup';

function jsonResponse(data: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => data,
  } as unknown as Response;
}

describe('useFacebookOAuth', () => {
  const wrapper = ({ children }: { children: ReactNode }) => children;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRefresh.mockResolvedValue(undefined);
    mockOpenOAuthPopup.mockReturnValue({ closed: false });
    mockWaitForOAuthPopup.mockResolvedValue(undefined);
  });

  it('starts at the Facebook route, opens the popup and refreshes accounts on success', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ success: true, auth_url: 'https://www.facebook.com/v23.0/dialog/oauth?x=1' }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useFacebookOAuth(), { wrapper });
    await act(async () => {
      await result.current.startOAuth();
    });

    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/facebook-auth/start');
    expect(mockOpenOAuthPopup).toHaveBeenCalledWith('https://www.facebook.com/v23.0/dialog/oauth?x=1', 'Facebook OAuth');
    expect(mockWaitForOAuthPopup).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        successType: 'facebook-oauth-success',
        flowId: 'flow-1',
        errorType: 'facebook-oauth-error',
      }),
    );
    expect(mockRefresh).toHaveBeenCalledWith({ queryKey: ['social-accounts'] });
    expect(result.current.error).toBeNull();
    expect(trackClientEvent).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('surfaces the popup error, leaves the accounts untouched and reports the failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ success: true, auth_url: 'https://x' })));
    mockWaitForOAuthPopup.mockRejectedValue(new Error('No Facebook Pages were found'));
    mockToOAuthErrorMessage.mockReturnValue('Falhou');

    const { result } = renderHook(() => useFacebookOAuth(), { wrapper });
    await act(async () => {
      await result.current.startOAuth();
    });

    expect(result.current.error).toBe('Falhou');
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(trackClientEvent).toHaveBeenCalledWith('oauth_connect_failed', {
      provider: 'facebook',
      code: 'unknown',
      detail: 'No Facebook Pages were found',
    });
    vi.unstubAllGlobals();
  });

  it('refreshes the accounts and reports diagnostics when the popup closed without a result', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ success: true, auth_url: 'https://x' })));
    const diagnostics = {
      elapsed_ms: 17250,
      flow_id_present: true,
      mirror_present: false,
      mirror_flow_match: false,
      mirror_fresh: false,
      mirror_payload_type: null,
    };
    mockWaitForOAuthPopup.mockRejectedValue(new OAuthError('popup-closed', undefined, diagnostics));
    mockToOAuthErrorMessage.mockReturnValue('A janela do OAuth foi fechada antes de concluir.');

    const { result } = renderHook(() => useFacebookOAuth(), { wrapper });
    await act(async () => {
      await result.current.startOAuth();
    });

    expect(result.current.error).toBe('A janela do OAuth foi fechada antes de concluir.');
    expect(mockRefresh).toHaveBeenCalledWith({ queryKey: ['social-accounts'] });
    expect(trackClientEvent).toHaveBeenCalledWith('oauth_connect_failed', {
      provider: 'facebook',
      code: 'popup-closed',
      detail: undefined,
      ...diagnostics,
    });
    vi.unstubAllGlobals();
  });
});
